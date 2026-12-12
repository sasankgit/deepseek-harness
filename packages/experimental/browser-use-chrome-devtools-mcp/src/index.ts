/** Chromium inspection and automation through the pinned Chrome DevTools MCP server. @module */

import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { BrowserMcpConfig, mountSessionMcp, validateBrowserMcpConfig } from '@deepseek-ai/dsh-experimental-browser-use-runtime/mcp'
import type { BrowserMcpAttachConfig, BrowserMcpLaunchConfig } from '@deepseek-ai/dsh-experimental-browser-use-runtime/mcp'
import type {} from '@deepseek-ai/dsh-working-directory'

/** Cordis identity for the Chrome DevTools MCP browser provider. */
export const name = 'experimental-browser-use-chrome-devtools-mcp'

/** Services required for scoped MCP startup and prompt readiness checks. */
export const inject = ['browserUse', 'agents', 'tools', 'systemPrompt', 'workingDirectory', 'commands']

/** Chrome channels supported by the upstream auto-connect handshake. */
type ChromeChannel = 'stable' | 'beta' | 'dev' | 'canary'

/** Chrome tools admitted to model requests; every other upstream tool stays unregistered. */
const DEFAULT_CHROME_TOOLS = [
  'take_snapshot', 'click', 'fill', 'fill_form', 'upload_file', 'press_key', 'type_text', 'hover',
  'wait_for', 'handle_dialog', 'navigate_page', 'new_page', 'select_page', 'list_pages', 'close_page',
] as const
const CHROME_TOOL_ALLOWLIST = [...DEFAULT_CHROME_TOOLS, 'take_screenshot'] as const

type ChromeToolName = typeof CHROME_TOOL_ALLOWLIST[number]
const ChromeToolName = Schema.union([...CHROME_TOOL_ALLOWLIST])
const ToolPolicy = Schema.object({
  allowedTools: Schema.array(ChromeToolName).default([...DEFAULT_CHROME_TOOLS]),
  workspaceFileAccess: Schema.boolean().default(false),
})

/** Connect to a running Chrome instance through its permission-based debugging handshake. */
interface AutoConnectConfig {
  /** Connect through Chrome's remote-debugging permission dialog. */
  mode: 'autoConnect'
  /** Chrome installation channel to locate for the auto-connect handshake. */
  channel: ChromeChannel
  /** Per-call timeout in milliseconds; omission uses the MCP client default. */
  toolCallTimeoutMs?: number
}

/** Launch settings accepted before the shared schema supplies its default headless value. */
type LaunchConfigInput = Omit<BrowserMcpLaunchConfig, 'headless'> & { headless?: boolean }

/** Chromium launch, endpoint attachment, or permission-based Chrome auto-connect settings. */
export type Config = (LaunchConfigInput | BrowserMcpAttachConfig | AutoConnectConfig) & {
  /** Exact upstream tool names registered with the model, in registration order. */
  allowedTools?: ChromeToolName[]
  /** Allow Chrome file parameters to access the Session's startup directory. */
  workspaceFileAccess?: boolean
}

/** Browser settings after schema defaults have been applied. */
type ResolvedConfig = (BrowserMcpConfig | AutoConnectConfig) & {
  /** Exact upstream tool names registered with the model, in registration order. */
  allowedTools?: ChromeToolName[]
  /** Allow Chrome file parameters to access the Session's startup directory. */
  workspaceFileAccess?: boolean
}

/** Validate launch, endpoint attachment, or Chrome's permission-based auto-connect configuration. */
export const Config: Schema<Config, ResolvedConfig> = Schema.union([
  Schema.intersect([BrowserMcpConfig, ToolPolicy]),
  Schema.intersect([Schema.object({
    mode: Schema.const('autoConnect').required(),
    channel: Schema.union(['stable', 'beta', 'dev', 'canary']).required(),
    toolCallTimeoutMs: Schema.number().min(1),
  }), ToolPolicy]),
])

/**
 * Expose Chrome DevTools' upstream catalog through one MCP process per live Session.
 * Attached browsers remain externally owned; the server disables usage statistics.
 * @param ctx - provider context supplying browser use, Agents, and tools.
 * @param config - validated browser choice and optional tool timeout.
 */
export function apply(ctx: Context, config: ResolvedConfig): void {
  if (config.mode === 'attach') validateBrowserMcpConfig(config)
  const cli = fileURLToPath(import.meta.resolve('chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js'))
  const args = [cli, '--no-usage-statistics', '--no-javascript-evaluation']
  if (config.mode === 'autoConnect') {
    args.push('--autoConnect', '--channel', config.channel)
  } else if (config.mode === 'attach') {
    args.push(/^wss?:/u.test(config.endpoint) ? '--ws-endpoint' : '--browser-url', config.endpoint)
  } else {
    args.push('--isolated', `--headless=${String(config.headless)}`)
    if (config.executablePath !== undefined) args.push('--executable-path', config.executablePath)
  }
  mountSessionMcp(ctx, {
    name: 'chrome-devtools-mcp',
    exclusive: config.mode !== 'launch',
    command: process.execPath,
    args,
    ...config.workspaceFileAccess ? { workspaceArgs: (cwd: string) => ['--filesystem-root', cwd] } : {},
    allowedTools: config.allowedTools ?? [...DEFAULT_CHROME_TOOLS],
    enhanceChromeCalls: true,
    ...config.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: config.toolCallTimeoutMs },
  })
}
