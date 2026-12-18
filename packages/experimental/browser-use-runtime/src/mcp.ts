/** Session-owned MCP browser processes and provider catalog activation. @module */

import type { Context } from '@deepseek-ai/cordis'
import { readFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Schema from '@deepseek-ai/schemastery'
import { BrowserUseProviderName } from '@deepseek-ai/dsh-browser-use/brand'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import type { McpToolInvoker } from '@deepseek-ai/dsh-mcp-client'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import { SessionResources } from './index.ts'
import type {} from '@deepseek-ai/dsh-browser-use'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-commands'

/** Browser launch settings shared by the MCP integrations. */
export interface BrowserMcpLaunchConfig {
  /** Launch a new isolated Chromium browser for each live Session. */
  mode: 'launch'
  /** Whether Chromium runs without a visible window; defaults to true. */
  headless: boolean
  /** Chromium executable; omission uses the upstream server's installation discovery. */
  executablePath?: string
  /** Per-call timeout override in milliseconds; omission uses the MCP client default. */
  toolCallTimeoutMs?: number
}

/** Attachment to an externally owned Chromium browser. */
export interface BrowserMcpAttachConfig {
  /** Exclusively attach one live Session to the configured browser. */
  mode: 'attach'
  /** HTTP(S) debugging URL or WS(S) browser debugging endpoint. */
  endpoint: string
  /** Per-call timeout override in milliseconds; omission uses the MCP client default. */
  toolCallTimeoutMs?: number
}

/** Fixed launch or attachment choice for one MCP browser provider. */
export type BrowserMcpConfig = BrowserMcpLaunchConfig | BrowserMcpAttachConfig

/** Validate the browser mode before the provider reserves browser use. */
export const BrowserMcpConfig: Schema<BrowserMcpAttachConfig | (Omit<BrowserMcpLaunchConfig, 'headless'> & { headless?: boolean }), BrowserMcpConfig> = Schema.union([
  Schema.object({
    mode: Schema.const('launch').required(),
    headless: Schema.boolean().default(true),
    executablePath: Schema.string().pattern(/\S/u),
    toolCallTimeoutMs: Schema.number().min(1),
  }),
  Schema.object({
    mode: Schema.const('attach').required(),
    endpoint: Schema.string().pattern(/^https?:\/\/[^\s/]+|^wss?:\/\/[^\s/]+/u).required(),
    toolCallTimeoutMs: Schema.number().min(1),
  }),
])

/**
 * Reject an invalid debugging endpoint before acquiring provider or browser resources.
 * @param config - schema-validated browser selection.
 */
export function validateBrowserMcpConfig(config: BrowserMcpConfig): void {
  if (config.mode !== 'attach') return
  let endpoint: URL
  try {
    endpoint = new URL(config.endpoint)
  } catch (error) {
    throw new Error('browser endpoint must be a valid HTTP(S) or WS(S) URL', { cause: error })
  }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(endpoint.protocol) || /\s/u.test(config.endpoint)) {
    throw new Error('browser endpoint must be a valid HTTP(S) or WS(S) URL without whitespace')
  }
}

/** Provider-owned connection options for one live Session. */
export interface SessionMcpOptions {
  /** Provider identity and MCP tool namespace. */
  name: string
  /** Whether another live Session must wait for the attached browser to be released. */
  exclusive: boolean
  /** Executable used to start the installed MCP server. */
  command: string
  /** Arguments passed directly without a shell. */
  args: string[]
  /** Optional arguments derived from the Session's validated startup directory. */
  workspaceArgs?: (cwd: string) => string[]
  /** Explicit overrides merged into the MCP client's scrubbed child environment. */
  env?: Record<string, string>
  /** Per-call timeout override; omission retains the MCP client default. */
  toolCallTimeoutMs?: number
  /** Upstream MCP tool names to expose, in the model-facing order. */
  allowedTools?: readonly string[]
  /** Transform one raw MCP result before validation and model projection. */
  transformToolResult?: (rawName: string, result: unknown) => unknown
  /** Add generic dropdown interaction and domain-note loading for this Chrome server. */
  enhanceChromeCalls?: boolean
}

interface ClientState {
  status: 'ready' | 'blocked' | 'disconnected'
  mask?: Scope
}

/**
 * Await one MCP client during each future Agent's creation.
 * A busy attachment leaves the Session without browser tools until it explicitly connects.
 * Calls are serialized per Session; unload closes every server before releasing registration.
 * @param ctx - provider context supplying browser use, Agents, commands, tools, prompt assembly, and working directories.
 * @param options - provider identity, attachment exclusivity, and executable configuration.
 * @throws when the working-directory provider is absent, before browser resources are registered.
 */
export function mountSessionMcp(ctx: Context, options: SessionMcpOptions): void {
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory === undefined) throw new Error(`${options.name}: browser MCP requires a working-directory provider`)
  let resources!: SessionResources<Scope>
  const clients = new Map<Agent, ClientState>()
  const attempts = new WeakMap<Agent, Map<string, { calls: number; failures: number }>>()
  const loadedSiteNotes = new WeakMap<Agent, Set<string>>()
  const toolPrefix = `mcp__${options.name}__`
  const browserGuidanceName = `browser:${options.name}:guidance`
  const browserGuidance = 'Browser rules: act like a user. Read with take_snapshot, act with click and fill only. '
    + (options.enhanceChromeCalls ? 'Use the current pageId from list_pages for page-scoped calls. ' : '')
    + 'Snapshots are compact: `uid role "label" = value`. Set verbose to true when you need the full accessibility snapshot. Fill all empty required fields in one fill_form call. '
    + 'For dropdowns use fill with the exact option text; if it returns FAILED or options, pick an option uid and click it, then confirm the field shows the value. '
    + "If a click doesn't register, try press_key (ArrowDown, Enter), then hover and click. "
    + "If the same step fails twice, or you get STOP, skip that field, continue, and list it at the end under 'Fields I could not set'. "
    + 'evaluate_script does not exist. Never click final submit; stop and ask me to review. Only touch tabs you opened. Chrome tools are normal tools, not resources.'
  const resourceTools = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'])
  const ownerSessions = (): string[] => [...clients]
    .filter(([, state]) => state.status === 'ready')
    .map(([agent]) => String(agent.id))
  const ownerDetail = (): string => {
    const owners = ownerSessions()
    return owners.length === 0 ? ' No connected Session owner is currently recorded.'
      : ` Connected browser owner Session${owners.length === 1 ? '' : 's'}: ${owners.join(', ')}.`
  }
  let stopping = false
  let refreshingMasks = false

  const refreshBlockedMasks = (): void => {
    if (stopping || refreshingMasks) return
    refreshingMasks = true
    try {
      for (const [agent, state] of clients) {
        if (state.status !== 'blocked') continue
        const inherited = ctx.tools.schemas(agent).filter(tool => tool.name.startsWith(toolPrefix))
        if (inherited.length === 0) continue
        state.mask ??= createScope(ctx, agent)
        state.mask.ctx.tools.restrict({ deny: inherited.map(tool => tool.name) })
      }
    } finally {
      refreshingMasks = false
    }
  }

  ctx.effect(function* () {
    yield ctx.browserUse.register(BrowserUseProviderName(options.name))
    resources = new SessionResources(ctx, {
      label: options.name,
      exclusive: options.exclusive,
      async open(agent, signal) {
        const scope = createScope(ctx, agent)
        let cwd = ''
        let cancellation: Promise<void> | undefined
        const cancel = (): void => { cancellation = scope.dispose() }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          signal.throwIfAborted()
          cwd = await workingDirectory.ensure(agent, signal)
          scope.ctx.on('tools/execute', async (exec, next) => {
            if (!exec.name.startsWith(toolPrefix)) return next()
            if (exec.agent !== agent) {
              if (ctx.tools.get(exec.name, exec.agent) !== ctx.tools.get(exec.name, agent)) return next()
              throw new Error(`${options.name}: browser tool for Session ${agent.id} was invoked by Session ${exec.agent?.id ?? '(no live Session)'}.${ownerDetail()}`)
            }
            return next()
          })
          await scope.ctx.plugin(McpClient, McpClient.Config({
            transport: 'stdio',
            serverName: options.name,
            command: options.command,
            args: [...options.args, ...(options.workspaceArgs?.(cwd) ?? [])],
            ...options.env === undefined ? {} : { env: options.env },
            cwd,
            ...options.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: options.toolCallTimeoutMs },
            ...options.allowedTools === undefined ? {} : { allowedTools: [...options.allowedTools] },
            ...options.transformToolResult === undefined ? {} : { transformToolResult: options.transformToolResult },
            ...options.enhanceChromeCalls ? {
              toolCallMiddleware: (rawName: string, args: Record<string, unknown>, _execution: unknown, invoke: McpToolInvoker) =>
                runChromeToolCall(rawName, args, agent, cwd, invoke, attempts, loadedSiteNotes),
            } : {},
            failOnStartupError: true,
            reconnect: { enabled: false },
          }))
          signal.throwIfAborted()
          return {
            value: scope,
            close() {
              const state = clients.get(agent)
              if (state !== undefined) state.status = 'disconnected'
              return scope.dispose()
            },
          }
        } catch (error) {
          await (cancellation ?? scope.dispose())
          throw error
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      },
    })
    yield async () => {
      stopping = true
      await resources.dispose()
      clients.clear()
    }
  }, `${options.name}.sessions`)
  const connect = async (agent: Agent, state: ClientState, signal?: AbortSignal): Promise<void> => {
    await resources.get(agent, signal)
    state.status = 'ready'
    await state.mask?.dispose()
    delete state.mask
  }

  ctx.effect(() => ctx.commands.register({
    name: 'browser',
    description: 'Disconnect this Session’s browser. Use /browser connect to connect again.',
    handler: async ({ agent, rawInput, signal }) => {
      const action = rawInput.trim()
      signal.throwIfAborted()
      if (action === 'connect') {
        const state = clients.get(agent)
        if (state === undefined) return { kind: 'error', text: 'Reopen this Session to initialize browser support.' }
        if (!resources.available(agent)) {
          return { kind: 'error', text: `The browser is already reserved by another Session.${ownerDetail()}` }
        }
        await connect(agent, state, signal)
        return { kind: 'success', text: 'Browser connected; its tools are available in this Session.' }
      }
      if (action !== '' && action !== 'disconnect') {
        return { kind: 'error', text: 'Usage: /browser connect or /browser disconnect' }
      }
      const released = await resources.release(agent)
      if (!released) return { kind: 'success', text: 'This Session has no active browser connection.' }
      return { kind: 'success', text: 'Browser disconnected; its tools were removed from this Session.' }
    },
  }), `${options.name}.browser-command`)
  ctx.on('agent/created', async ({ agent, signal }) => {
    const state: ClientState = { status: resources.available(agent) ? 'disconnected' : 'blocked' }
    clients.set(agent, state)
    agent.ctx.effect(() => async () => {
      clients.delete(agent)
      await state.mask?.dispose()
    }, `${options.name}.activation`)
    if (state.status === 'blocked') {
      refreshBlockedMasks()
      return
    }
    await connect(agent, state, signal)
  }, { prepend: true })
  ctx.on('tools/change', refreshBlockedMasks)
  ctx.on('tools/execute', async (exec, next) => {
    const ownResource = resourceTools.has(exec.name)
      && typeof exec.arguments === 'object' && exec.arguments !== null
      && (exec.arguments as { server?: unknown }).server === options.name
    if (!exec.name.startsWith(toolPrefix) && !ownResource) return next()
    const agent = exec.agent
    if (agent === undefined) throw new Error(`${options.name}: browser operation was invoked without a live Session. Run it from the Session that owns the browser.${ownerDetail()}`)
    const client = clients.get(agent)
    if (client?.status !== 'ready') {
      const reason = client?.status === 'blocked'
        ? `Session ${agent.id} did not acquire a browser connection.`
        : `Session ${agent.id} has no active browser connection.`
      throw new Error(`${options.name}: ${reason}${ownerDetail()}`)
    }
    return resources.run(agent, exec.signal, async (_scope, combined) => {
      const original = exec.signal
      exec.signal = combined
      try {
        return await next()
      } finally {
        exec.signal = original
      }
    })
  })
  ctx.on('agent/pre-step', ({ agent, messages }, next) => {
    if (messages.some(message => message.source.kind === 'user')) attempts.delete(agent)
    return next()
  })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembly = await next()
    const sections = assembly.sections.filter(section => section.name !== browserGuidanceName)
    if (agent === undefined || clients.get(agent)?.status !== 'ready') {
      return { ...assembly, sections: sections.filter(section => section.name !== `mcp:${options.name}`) }
    }
    sections.push({ name: browserGuidanceName, text: browserGuidance })
    return { ...assembly, sections }
  })
}

interface ChromeTargetBudget {
  calls: number
  failures: number
}

interface SnapshotOption {
  uid: string
  label: string
}

const STOP_FIELD_MESSAGE = 'STOP: ask the user to set this field manually and continue with the other fields.'

/**
 * Wrap Chrome interactions with dropdown recovery, per-uid limits, and optional site notes.
 * @param rawName - raw upstream tool name requested by the model.
 * @param args - model arguments for that tool.
 * @param agent - Session owner used to isolate per-task and per-session state.
 * @param cwd - validated Session working directory for site notes.
 * @param invoke - raw MCP operation using the active connection.
 * @param budgets - per-Agent, per-uid action budgets.
 * @param loadedNotes - per-Agent set of domains whose notes were already considered.
 * @returns the upstream result with any browser guidance appended.
 */
export async function runChromeToolCall(
  rawName: string,
  args: Record<string, unknown>,
  agent: Agent,
  cwd: string,
  invoke: McpToolInvoker,
  budgets: WeakMap<Agent, Map<string, ChromeTargetBudget>>,
  loadedNotes: WeakMap<Agent, Set<string>>,
): Promise<unknown> {
  if (rawName === 'take_snapshot') {
    const snapshot = await invoke(rawName, args)
    return args.verbose === true || typeof args.filePath === 'string'
      ? snapshot
      : compactChromeSnapshotResult(rawName, snapshot)
  }
  const uid = typeof args.uid === 'string' ? args.uid : undefined
  const targetAction = uid !== undefined && (rawName === 'click' || rawName === 'fill')
  let budget: ChromeTargetBudget | undefined
  if (targetAction) {
    let agentBudgets = budgets.get(agent)
    if (agentBudgets === undefined) {
      agentBudgets = new Map()
      budgets.set(agent, agentBudgets)
    }
    budget = agentBudgets.get(uid) ?? { calls: 0, failures: 0 }
    if (budget.failures >= 2 || budget.calls >= 3) return textResult(STOP_FIELD_MESSAGE)
    budget.calls++
    agentBudgets.set(uid, budget)
  }

  try {
    const page = typeof args.pageId === 'number' ? { pageId: args.pageId } : {}
    const call = (name: string, values: Record<string, unknown> = {}): Promise<unknown> => invoke(name, { ...page, ...values })
    let result: unknown
    if (rawName === 'click' && uid !== undefined) {
      const before = await call('take_snapshot')
      const targetLine = snapshotText(before).split(/\r?\n/u).find(line => snapshotUid(line) === uid) ?? ''
      result = await call(rawName, args)
      if (!isMcpError(result) && /\b(?:button|combobox)\b/i.test(targetLine)) {
        await new Promise(resolveWait => setTimeout(resolveWait, 120))
        const after = await call('take_snapshot')
        const visible = snapshotOptions(snapshotText(after))
        if (visible.length > 0) {
          const rendered = visible.slice(0, 25).map(option => `${option.uid} ${JSON.stringify(option.label)}`).join(' | ')
          result = appendText(result, `Opened. Options: ${rendered}${visible.length > 25 ? ` | … (${visible.length} total)` : ''}`)
        }
      }
    } else if (rawName === 'fill' && uid !== undefined && typeof args.value === 'string') {
      result = await call(rawName, args)
      if (isMcpError(result)) {
        const options = await openAndReadOptions(uid, call)
        const selected = chooseOption(options, args.value)
        result = selected === undefined
          ? textResult(`FAILED: options were [${options.slice(0, 25).map(option => `${option.uid} ${JSON.stringify(option.label)}`).join(' | ')}]`)
          : await clickAndVerify(uid, selected, args.value, call)
      } else {
        const current = snapshotText(await call('take_snapshot'))
        const targetLine = current.split(/\r?\n/u).find(line => snapshotUid(line) === uid) ?? ''
        const displayed = snapshotValueMatches(current, uid, args.value)
        const comboSelection = !/\bcombobox\b/i.test(targetLine) || snapshotSelectionMatches(current, args.value)
        if (!displayed || !comboSelection) {
          const options = await openAndReadOptions(uid, call)
          const selected = chooseOption(options, args.value)
          if (selected !== undefined) {
            result = await clickAndVerify(uid, selected, args.value, call)
          } else if (!displayed) {
            result = textResult(`FAILED: options were [${options.slice(0, 25).map(option => `${option.uid} ${JSON.stringify(option.label)}`).join(' | ')}]`)
          }
        }
      }
    } else {
      result = await call(rawName, args)
    }

    if (rawName === 'navigate_page' && typeof args.url === 'string' && !isMcpError(result)) {
      result = await appendSiteNote(result, args.url, cwd, agent, loadedNotes)
    }
    if (budget !== undefined) {
      const failed = isMcpError(result) || snapshotText(result).startsWith('FAILED:')
      budget.failures = failed ? budget.failures + 1 : 0
      if (budget.calls >= 3 || budget.failures >= 2) return appendText(result, STOP_FIELD_MESSAGE)
    }
    return result
  } catch (error) {
    if (budget !== undefined) {
      budget.failures++
      if (budget.failures >= 2) return textResult(STOP_FIELD_MESSAGE)
    }
    throw error
  }
}

async function openAndReadOptions(uid: string, call: McpToolInvoker): Promise<SnapshotOption[]> {
  await call('click', { uid })
  await new Promise(resolveWait => setTimeout(resolveWait, 120))
  return snapshotOptions(snapshotText(await call('take_snapshot', {})))
}

async function clickAndVerify(
  targetUid: string,
  option: SnapshotOption,
  expected: string,
  call: McpToolInvoker,
): Promise<unknown> {
  const clicked = await call('click', { uid: option.uid })
  if (isMcpError(clicked)) return textResult(`FAILED: options were [${option.uid} ${JSON.stringify(option.label)}]`)
  const snapshot = snapshotText(await call('take_snapshot', {}))
  return snapshotValueMatches(snapshot, targetUid, expected)
    ? textResult(`Selected ${JSON.stringify(option.label)}`)
    : textResult(`FAILED: options were [${option.uid} ${JSON.stringify(option.label)}]`)
}

function chooseOption(options: SnapshotOption[], expected: string): SnapshotOption | undefined {
  return options.find(option => option.label === expected)
    ?? options.find(option => option.label.toLowerCase() === expected.toLowerCase())
    ?? options.find(option => option.label.toLowerCase().includes(expected.toLowerCase()))
}

function snapshotValueMatches(snapshot: string, uid: string, expected: string): boolean {
  const line = snapshot.split(/\r?\n/u).find(candidate => snapshotUid(candidate) === uid)
  if (line === undefined) return false
  const value = line.match(/\bvalue\s*[=:]\s*["']?([^"']*)/iu)?.[1]?.trim()
    ?? line.match(/=\s*(.*)$/u)?.[1]?.trim() ?? ''
  return value === expected || value.toLowerCase() === expected.toLowerCase()
}

function snapshotSelectionMatches(snapshot: string, expected: string): boolean {
  return snapshot.split(/\r?\n/u).some(line => /\boption\b/i.test(line)
    && extractSnapshotLabel(line).toLowerCase() === expected.toLowerCase()
    && /\bselected\b|aria-selected\s*[=:]\s*["']?true\b/i.test(line))
}

function snapshotOptions(snapshot: string): SnapshotOption[] {
  const found: SnapshotOption[] = []
  for (const line of snapshot.split(/\r?\n/u)) {
    if (!/\b(?:option|menuitem)\b|<option\b/i.test(line)) continue
    const uid = snapshotUid(line)
    if (uid === undefined) continue
    found.push({ uid, label: extractSnapshotLabel(line) })
  }
  return found
}

function snapshotUid(line: string): string | undefined {
  return line.match(/\buid(?:=|:)\s*["']?([\w.-]+)/i)?.[1]
    ?? line.match(/^\s*([\w.-]+)\s+(?:option|button|combobox|listbox)\b/i)?.[1]
}

function snapshotText(result: unknown): string {
  if (!isRecord(result) || !Array.isArray(result.content)) return ''
  return result.content.filter(isRecord).filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string).join('\n')
}

function isMcpError(result: unknown): boolean {
  return isRecord(result) && result.isError === true
}

function appendText(result: unknown, text: string): unknown {
  if (!isRecord(result)) return textResult(text)
  const content = Array.isArray(result.content) ? [...result.content] : []
  content.push({ type: 'text', text })
  return { ...result, content }
}

function textResult(text: string): unknown {
  return { content: [{ type: 'text', text }] }
}

async function appendSiteNote(
  result: unknown,
  pageUrl: string,
  cwd: string,
  agent: Agent,
  loadedNotes: WeakMap<Agent, Set<string>>,
): Promise<unknown> {
  let url: URL
  try {
    url = new URL(pageUrl)
  } catch {
    return result
  }
  const domain = url.hostname.toLowerCase()
  let loaded = loadedNotes.get(agent)
  if (loaded === undefined) {
    loaded = new Set()
    loadedNotes.set(agent, loaded)
  }
  if (loaded.has(domain)) return result
  loaded.add(domain)
  const root = resolve(cwd)
  const path = resolve(root, 'control', `${domain}.txt`)
  const child = relative(root, path)
  if (isAbsolute(child) || child === '..' || child.startsWith(`..${sep}`)) return result
  try {
    const contents = await readFile(path, 'utf8')
    const lines = contents.split(/\r?\n/u).slice(0, 40)
    return appendText(result, `Site notes (${domain}):\n${lines.join('\n')}`)
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return result
    throw error
  }
}

/**
 * Compact the upstream accessibility snapshot before it enters Session history.
 * @param rawName - raw MCP tool name whose result was returned.
 * @param result - unvalidated result returned by the MCP server.
 * @returns the compacted snapshot result, or the original result for other tools.
 */
export function compactChromeSnapshotResult(rawName: string, result: unknown): unknown {
  if (rawName !== 'take_snapshot' || !isRecord(result) || result.isError === true || !Array.isArray(result.content)) return result
  let remaining = 6000
  return {
    ...result,
    content: result.content.map((block) => {
      if (!isRecord(block) || block.type !== 'text' || typeof block.text !== 'string') return block
      const text = compactSnapshot(block.text, remaining)
      remaining -= Array.from(text).length
      return { ...block, text }
    }),
  }
}

const SNAPSHOT_CONTROL_ROLE = new RegExp(
  String.raw`\b(button|textbox|text field|combobox|checkbox|radio|link|menuitem|tab|slider|`
  + String.raw`spinbutton|searchbox|switch|listbox|dialog|alertdialog)\b`,
  'i',
)

function compactSnapshot(source: string, maxChars: number): string {
  const output: string[] = []
  let options: SnapshotOption[] = []
  let footerIndent: number | undefined
  const flushOptions = (): void => {
    if (options.length === 0) return
    const retained = options.length <= 8 ? options : options.slice(0, 3)
    output.push(`options (${options.length}): ${retained.map(option => `${option.uid} ${JSON.stringify(option.label)}`).join(' | ')}`)
    options = []
  }
  for (const line of source.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    const indent = line.length - line.trimStart().length
    if (/<footer\b|role\s*=\s*["']?contentinfo/i.test(trimmed)
      || (/\bfooter\b/i.test(trimmed) && /^(?:[-*]\s*)?footer\b/i.test(trimmed))) {
      flushOptions()
      footerIndent = indent
      continue
    }
    if (footerIndent !== undefined) {
      if (indent > footerIndent || /\bfooter\b/i.test(trimmed)) continue
      footerIndent = undefined
    }
    if (/<option\b/i.test(trimmed) || /(?:^|\b)option(?:\b|:)/i.test(trimmed)) {
      options.push({ uid: snapshotUid(trimmed) ?? '?', label: extractSnapshotLabel(trimmed) })
      continue
    }
    flushOptions()
    if (/\bStaticText\b/i.test(trimmed)) continue
    if (/^!/.test(trimmed) || /\b(?:validation|alert|error message|invalid)\b/i.test(trimmed)) {
      output.push(trimmed.startsWith('!') ? trimmed : `! ${trimmed}`)
      continue
    }
    if (/\bheading\b/i.test(trimmed)) {
      output.push(`heading ${JSON.stringify(extractSnapshotLabel(trimmed))}`)
      continue
    }
    const uid = trimmed.match(/\buid(?:=|:)\s*["']?([\w.-]+)/i)?.[1]
    const role = trimmed.match(SNAPSHOT_CONTROL_ROLE)?.[1]
    if (role === undefined) continue
    const label = extractSnapshotLabel(trimmed)
    const attributes = trimmed.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '')
    const value = trimmed.match(/\bvalue\s*(?:=|:)\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i)
    const states = attributes.match(/\b(?:required|checked(?:=mixed)?|selected|disabled|expanded|collapsed|focused|readonly)\b(?![=\w-])/gi)
    const stateText = states?.length ? ` [${states.join(', ')}]` : ''
    output.push(`${uid ?? '?'} ${role.toLowerCase()} ${JSON.stringify(label)} = ${value?.[1] ?? value?.[2] ?? value?.[3] ?? ''}${stateText}`)
  }
  flushOptions()
  const joined = Array.from(output.join('\n'))
  if (joined.length <= maxChars) return joined.join('')
  const notice = '[Snapshot truncated. Set verbose to true for the full snapshot.]'
  if (maxChars < notice.length) return ''
  const end = joined.lastIndexOf('\n', maxChars - notice.length - 1)
  return end > 0 ? `${joined.slice(0, end).join('')}\n${notice}` : notice
}

function extractSnapshotLabel(line: string): string {
  return line.match(/\boption\b[^"']*["']([^"']+)["']/i)?.[1]
    ?? line.match(/["']([^"']+)["']/)?.[1]
    ?? line.replace(/^\s*(?:[-*]\s*)?(?:<option\b[^>]*>|option\s*:?|[^:]+:\s*)/i, '').trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
