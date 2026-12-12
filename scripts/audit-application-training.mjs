/** Compare curated application calls with the pinned browser catalog without exporting examples. */
import { createRequire } from 'node:module'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { load } from 'js-yaml'

const root = new URL('../', import.meta.url)
const directory = process.argv[2] ?? fileURLToPath(new URL('automation_trainingjsonl/', root))
const bridgeRequire = createRequire(new URL('packages/mcp/mcp-client/package.json', root))
const providerRequire = createRequire(new URL('packages/experimental/browser-use-chrome-devtools-mcp/package.json', root))
const { Client } = await import(pathToFileURL(bridgeRequire.resolve('@modelcontextprotocol/client')).href)
const { StdioClientTransport } = await import(pathToFileURL(bridgeRequire.resolve('@modelcontextprotocol/client/stdio')).href)
const overlay = load(await readFile(new URL('apps/web/job-application.overlay.yml', root), 'utf8'))
const allowed = overlay.find(row => row.id === 'browser-use-chrome').config.allowedTools
const client = new Client({ name: 'application-training-audit', version: '1.0.0' })
const cli = providerRequire.resolve('chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js')
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [cli, '--no-usage-statistics', '--no-javascript-evaluation', '--headless'],
})
const catalog = new Map()
try {
  await client.connect(transport)
  let cursor
  do {
    const response = await client.listTools(cursor === undefined ? undefined : { cursor })
    for (const tool of response.tools) catalog.set(tool.name, tool.inputSchema)
    cursor = response.nextCursor
  } while (cursor !== undefined)
} finally {
  await client.close()
}
for (const name of allowed) {
  if (!catalog.has(name)) throw new Error(`The pinned Chrome server does not expose ${name}`)
}

const stats = { files: 0, examples: 0, calls: 0, queueCalls: 0, incompatibleExamples: 0 }
const issues = new Map()
const addIssue = issue => issues.set(issue, (issues.get(issue) ?? 0) + 1)
const browserPrefix = /^(?:mcp__chrome-devtools-mcp__|mcp__chrome_devtools__|mcp_chrome_devtools_)/u
for (const file of (await readdir(directory)).filter(name => name.endsWith('.jsonl')).sort()) {
  stats.files++
  const lines = (await readFile(join(directory, file), 'utf8')).replace(/^\uFEFF/u, '').split(/\r?\n/u)
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      throw new Error(`Invalid JSON in file ${stats.files}, line ${index + 1}`)
    }
    if (row.kind !== 'example') continue
    stats.examples++
    if (!Array.isArray(row.messages)) throw new Error(`Missing example messages in file ${stats.files}, line ${index + 1}`)
    const pending = new Set()
    const seen = new Set()
    let compatible = true
    const issue = name => {
      compatible = false
      addIssue(name)
    }
    for (const message of row.messages) {
      if (message.role === 'tool' && !pending.delete(message.tool_call_id)) issue('unmatched tool result')
      if (message.role !== 'tool' && pending.size > 0) issue('tool result missing before next message')
      if (message.role !== 'assistant') continue
      for (const call of message.tool_calls ?? []) {
        stats.calls++
        if (typeof call.id !== 'string' || seen.has(call.id)) issue('missing or duplicate call ID')
        seen.add(call.id)
        pending.add(call.id)
        const definition = call.function
        if (typeof definition?.name !== 'string') {
          issue('missing tool name')
          continue
        }
        let args
        try {
          args = typeof definition.arguments === 'string' ? JSON.parse(definition.arguments) : definition.arguments
        } catch {
          issue('invalid JSON arguments')
          continue
        }
        if (args === null || typeof args !== 'object' || Array.isArray(args)) {
          issue('arguments must be an object')
          continue
        }
        const name = definition.name.replace(browserPrefix, '')
        if (name === 'pwsh' && args.command === 'python sql_db/applications.py pending') {
          stats.queueCalls++
          if (typeof args.description !== 'string' || !args.description.trim()) issue('queue call missing description')
          continue
        }
        if (!allowed.includes(name)) {
          if (name === 'evaluate_script') issue('browser script evaluation disabled')
          else issue(catalog.has(name) ? `browser tool disabled: ${name}` : 'tool unavailable in the application preset')
          continue
        }
        const schema = catalog.get(name)
        if (Object.hasOwn(args, 'filePath') || Object.hasOwn(args, 'filePaths')) addIssue('rebind captured file paths for replay')
        delete args.toolSummary
        if (name === 'take_snapshot') delete args.filePath
        if (schema.required?.some(key => !Object.hasOwn(args, key))) issue(`required argument missing: ${name}`)
        if (Object.keys(args).some(key => !Object.hasOwn(schema.properties ?? {}, key))) issue(`unsupported argument: ${name}`)
      }
    }
    if (pending.size > 0) issue('unmatched tool call')
    if (!compatible) stats.incompatibleExamples++
  }
}
console.log(JSON.stringify({ ...stats, findings: Object.fromEntries(issues) }, null, 2))
if (stats.examples === 0 || stats.incompatibleExamples > 0 || stats.queueCalls === 0) process.exitCode = 1
