/** Session-owned MCP browser processes and provider catalog activation. @module */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Schema from '@deepseek-ai/schemastery'
import { BrowserUseProviderName } from '@deepseek-ai/dsh-browser-use/brand'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import { SessionResources } from './index.ts'
import type {} from '@deepseek-ai/dsh-browser-use'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-working-directory'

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
  /** Explicit overrides merged into the MCP client's scrubbed child environment. */
  env?: Record<string, string>
  /** Per-call timeout override; omission retains the MCP client default. */
  toolCallTimeoutMs?: number
}

const resourceTools = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'])

function targetsServer(server: string, name: string, args: unknown): boolean {
  return name.startsWith(`mcp__${server}__`) || (resourceTools.has(name)
    && typeof args === 'object' && args !== null && 'server' in args && args.server === server)
}

/**
 * Publish one MCP client's tools in the provider context for all its Sessions.
 * Refresh replaces the client, while Session creation and disposal leave it alone.
 * @param ctx - provider context supplying browser use and tools.
 * @param options - shared server identity and executable configuration.
 * @returns readiness of the initial discovery attempt. After a failure, refresh can retry startup.
 */
export async function mountSharedMcp(ctx: Context, options: Omit<SessionMcpOptions, 'exclusive'>): Promise<void> {
  const config = McpClient.Config({
    transport: 'stdio',
    serverName: options.name,
    command: options.command,
    args: options.args,
    cwd: process.cwd(),
    ...options.env === undefined ? {} : { env: options.env },
    ...options.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: options.toolCallTimeoutMs },
    failOnStartupError: true,
  })
  const start = () => ctx.plugin(McpClient, config)
  let client: ReturnType<typeof start> | undefined
  let refreshing: Promise<{ interrupted: boolean }> | undefined
  let stopping = false
  let activeCalls = 0

  ctx.effect(function* () {
    yield ctx.browserUse.register(BrowserUseProviderName(options.name))
    yield async () => {
      stopping = true
      await client?.dispose()
    }
    client = start()
    ctx.browserUse.setActivity(() => activeCalls > 0)
    ctx.browserUse.setRefresh(() => refreshing ??= Promise.resolve().then(async () => {
      const interrupted = activeCalls > 0
      await client?.dispose()
      if (stopping) throw new Error(`${options.name}: browser provider is unloading`)
      client = start()
      await client
      return { interrupted }
    }).finally(() => { refreshing = undefined }))
  }, `${options.name}.shared`)

  ctx.on('tools/execute', async (exec, next) => {
    if (!targetsServer(options.name, exec.name, exec.arguments)) return next()
    if (refreshing !== undefined || stopping) throw new Error(`${options.name}: browser connection is restarting or unloading`)
    activeCalls++
    try {
      return await next()
    } finally {
      activeCalls--
    }
  })
  try {
    await client
  } catch (error) {
    ctx.logger.warn(`${options.name}: browser tools could not start. Use Refresh tools to retry.`, error)
  }
}

interface ClientState {
  status: 'ready' | 'blocked'
  mask?: Scope
}

/** Handle a mounted browser MCP provider exposes to callers (the Host refresh path). */
export interface MountSessionMcpHandle {
  /**
   * Release every live Session's browser connection, close those MCP clients, and
   * re-establish fresh clients for every currently live Agent plus future ones, so
   * browser tools stay listed without a process restart or browser tab close.
   * @param signal - cancels the re-establishment; already performed closes stay closed.
   * @returns whether any browser operation was mid-flight and was interrupted.
   * @throws when closing or re-establishment fails, leaving the provider still enabled.
   */
  refresh(signal?: AbortSignal): Promise<{ interrupted: boolean }>
}

/**
 * Await one MCP client during each future Agent's creation.
 * A busy attachment leaves that activation without browser tools; its other turns continue.
 * Calls are serialized per Session; unload closes every server before releasing registration.
 * @param ctx - provider context supplying browser use, Agents, tools, prompt assembly, and working directories.
 * @param options - provider identity, attachment exclusivity, and executable configuration.
 * @returns a host handle whose refresh releases and re-establishes every live Session's browser tools.
 * @throws when the working-directory provider is absent, before browser resources are registered.
 */
export function mountSessionMcp(ctx: Context, options: SessionMcpOptions): MountSessionMcpHandle {
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory === undefined) throw new Error(`${options.name}: browser MCP requires a working-directory provider`)
  let resources!: SessionResources<Scope>
  const clients = new Map<Agent, ClientState>()
  const toolPrefix = `mcp__${options.name}__`
  const ownerSessions = (): string[] => [...clients]
    .filter(([, state]) => state.status === 'ready')
    .map(([agent]) => String(agent.id))
  const ownerDetail = (): string => {
    const owners = ownerSessions()
    return owners.length === 0 ? ' No connected browser Session is currently recorded.'
      : ` Connected browser Session${owners.length === 1 ? '' : 's'}: ${owners.join(', ')}.`
  }
  let stopping = false
  let refreshingMasks = false
  // Live in-flight browser operations, so a host refresh can report an interruption
  // before forcing one.
  const inFlight = new Set<Agent>()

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
        let cancellation: Promise<void> | undefined
        const cancel = (): void => { cancellation = scope.dispose() }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          signal.throwIfAborted()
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
            args: options.args,
            ...options.env === undefined ? {} : { env: options.env },
            cwd: await workingDirectory.ensure(agent, signal),
            ...options.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: options.toolCallTimeoutMs },
            failOnStartupError: true,
            reconnect: { enabled: false },
          }))
          signal.throwIfAborted()
          return {
            value: scope,
            close() {
              clients.delete(agent)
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
  ctx.on('agent/created', async ({ agent, signal }) => {
    const state: ClientState = { status: resources.available(agent) ? 'ready' : 'blocked' }
    agent.ctx.effect(() => async () => {
      clients.delete(agent)
      await state.mask?.dispose()
    }, `${options.name}.activation`)
    if (state.status === 'blocked') {
      clients.set(agent, state)
      refreshBlockedMasks()
      return
    }
    await resources.get(agent, signal)
    clients.set(agent, state)
  }, { prepend: true })
  ctx.on('tools/change', refreshBlockedMasks)
  ctx.on('tools/execute', async (exec, next) => {
    if (!targetsServer(options.name, exec.name, exec.arguments)) return next()
    const agent = exec.agent
    if (agent === undefined) throw new Error(`${options.name}: browser operation was invoked without a live Session. Run it from the Session that owns the browser.${ownerDetail()}`)
    const client = clients.get(agent)
    if (client?.status !== 'ready') {
      const reason = client?.status === 'blocked'
        ? `Session ${agent.id} did not acquire a browser connection.`
        : `Session ${agent.id} has no active browser connection.`
      throw new Error(`${options.name}: ${reason}${ownerDetail()}`)
    }
    inFlight.add(agent)
    try {
      return await resources.run(agent, exec.signal, async (_scope, combined) => {
        const original = exec.signal
        exec.signal = combined
        try {
          return await next()
        } finally {
          exec.signal = original
        }
      })
    } finally {
      // A refused exclusive claim throws synchronously; the action never ran.
      inFlight.delete(agent)
    }
  })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembly = await next()
    if (agent === undefined || clients.get(agent)?.status === 'ready') return assembly
    return { ...assembly, sections: assembly.sections.filter(section => section.name !== `mcp:${options.name}`) }
  })

  const handle: MountSessionMcpHandle = {
    async refresh(signal) {
      const interrupted = inFlight.size > 0
      // Closing every Session's browser client releases the exclusive attachment and
      // tears down each MCP connection; the browser tabs themselves stay open (external).
      await resources.dispose()
      // A failed close retains its entries and rejects disposal; do not re-arm in that
      // case so the provider stays enabled and the error surfaces to the caller.
      clients.clear()
      resources.reset()
      signal?.throwIfAborted()
      if (stopping) return { interrupted }
      // Re-mount every currently live Agent's browser client so open chats keep
      // (and new chats get) browser tools without a process restart. No Session
      // owns the browser again until its first browser tool call.
      const agents = ctx.agents.list()
      for (const agent of agents) {
        signal?.throwIfAborted()
        const state: ClientState = { status: resources.available(agent) ? 'ready' : 'blocked' }
        if (state.status === 'ready') await resources.get(agent, signal)
        clients.set(agent, state)
      }
      refreshBlockedMasks()
      return { interrupted }
    },
  }
  ctx.browserUse.setRefresh(() => handle.refresh())
  ctx.browserUse.setActivity(() => inFlight.size > 0)
  return handle
}
