/** Real upstream MCP browser checks against private loopback pages and disposable Chromium. */
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import type { Plugin } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import BrowserUse from '@deepseek-ai/dsh-browser-use'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Llm from '@deepseek-ai/dsh-llm'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Projections from '@deepseek-ai/dsh-session-projection'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Commands from '@deepseek-ai/dsh-commands'
import { expect, vi } from 'vitest'
import type { BrowserMcpConfig } from '../src/mcp.ts'

export async function verifyMcpBrowser(
  provider: Pick<Plugin.Object<BrowserMcpConfig>, 'apply'>,
  namespace: string,
  navigate: { name: string; arguments(url: string): Record<string, unknown> },
  mode: 'launch' | 'attach',
  chromeFiles?: { workspaceFileAccess: true; allowedTools: string[] },
): Promise<void> {
  const executable = process.env.DSH_BROWSER_EXECUTABLE!
  const root = await mkdtemp(join(tmpdir(), 'dsh-browser-upstream-'))
  const observed = new Set<string>()
  const server = createServer((request, response) => {
    observed.add(request.url!)
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end('<!doctype html><title>DSH browser fixture</title><h1>Browser integration works</h1><input type="file" aria-label="Résumé">')
  })
  const ctx = new Context()
  let external: ReturnType<typeof spawn> | undefined
  let exited: Promise<unknown> | undefined
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Fixture has no TCP listener')
    const url = `http://127.0.0.1:${address.port}/${namespace}-${mode}`
    let browserConfig: BrowserMcpConfig = { mode: 'launch', headless: true, executablePath: executable }
    if (mode === 'attach') {
      const profile = join(root, 'external-profile')
      external = spawn(executable, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
      exited = once(external, 'exit')
      const portFile = join(profile, 'DevToolsActivePort')
      let port: string | undefined
      await vi.waitFor(async () => { port = (await readFile(portFile, 'utf8')).split('\n')[0]; expect(Number(port)).toBeGreaterThan(0) }, { timeout: 20000 })
      browserConfig = { mode: 'attach', endpoint: `http://127.0.0.1:${port}` }
    }
    const modules = new Map<string, unknown>([
      ['browserUse', BrowserUse], ['prompt', SystemPrompt], ['tools', Tools], ['toolExecutor', NativeToolExecutor], ['llm', Llm],
      ['sessions', Sessions], ['agents', Agents], ['loop', AgentLoop], ['projections', Projections], ['browser', provider],
      ['fs', LocalFileSystem], ['workingDirectory', WorkingDirectory], ['commands', Commands],
    ])
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, JSON.stringify([...modules.keys()].map(name => ({ id: name, name, config: name === 'loop' ? { agents: [] } : name === 'browser' ? { ...browserConfig, ...chromeFiles } : {} }))))
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    ctx.loader.internal = {
      version: 'v2',
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`Unexpected smoke module ${specifier}`)
        return modules.get(specifier)
      },
    } as unknown as NonNullable<typeof ctx.loader.internal>
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
    await ctx.loader.await()
    const owner = await ctx.agents.create({ sessionId: SessionId('browser-upstream'), meta: { cwd: root } })
    await owner.agent.whenIdle()
    await ctx.systemPrompt.assemble({ agent: owner.agent, scope: owner.agent, signal: new AbortController().signal })
    const schemas = ctx.tools.schemas(owner.agent)
    expect(schemas.length).toBeGreaterThan(5)
    expect(schemas.every(tool => tool.name.startsWith(`mcp__${namespace}__`))).toBe(true)
    const result = await executeToolFixture(ctx, { agent: owner.agent, name: `mcp__${namespace}__${navigate.name}`, arguments: navigate.arguments(url), callId: ToolCallId('navigate'), signal: new AbortController().signal })
    expect(result.isError, JSON.stringify(result.content)).toBe(false)
    expect(observed.has(`/${namespace}-${mode}`)).toBe(true)
    expect(result.content.length).toBeGreaterThan(0)
    if (chromeFiles !== undefined) {
      const pageLine = result.content.flatMap(block => block.type === 'text' ? block.text.split('\n') : [])
        .find(line => line.includes(url))
      const pageId = Number(pageLine?.match(/^(\d+):/u)?.[1])
      expect(pageId).toBeGreaterThanOrEqual(0)
      const call = (name: string, args: Record<string, unknown>) => executeToolFixture(ctx, {
        agent: owner.agent,
        name: `mcp__${namespace}__${name}`,
        arguments: { ...args, pageId },
        callId: ToolCallId(name),
        signal: new AbortController().signal,
      })
      const shotPath = join(root, 'posting.png')
      const shot = await call('take_screenshot', { filePath: shotPath, format: 'png' })
      expect(shot.isError, JSON.stringify(shot.content)).toBe(false)
      expect((await readFile(shotPath)).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')

      const snapshot = await call('take_snapshot', { verbose: true })
      const text = snapshot.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
      const uid = text.match(/uid=([\w.-]+)\s+[^\n]*"Résumé"/u)?.[1]
      expect(uid, text).toBeDefined()
      const resume = join(root, 'fixture-resume.txt')
      await writeFile(resume, 'Synthetic résumé.')
      const uploaded = await call('upload_file', { uid, filePaths: [resume] })
      expect(uploaded.isError, JSON.stringify(uploaded.content)).toBe(false)
      expect(uploaded.content).toEqual(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('fixture-resume.txt') })]))
    }
    if (browserConfig.mode === 'attach') {
      const waiting = await ctx.agents.create({ sessionId: SessionId('waiting-browser'), meta: { cwd: root } })
      const signal = new AbortController().signal
      expect(ctx.tools.schemas(waiting.agent)).toEqual([])
      const busy = await ctx.commands.execute(waiting.agent, '/browser connect', [], signal)
      expect(busy?.result).toMatchObject({ kind: 'error', text: expect.stringContaining(owner.agent.id) })
      expect(ctx.tools.schemas(waiting.agent)).toEqual([])
      await ctx.commands.execute(owner.agent, '/browser disconnect', [], signal)
      expect(ctx.tools.schemas(owner.agent)).toEqual([])
      const connected = await ctx.commands.execute(waiting.agent, '/browser connect', [], signal)
      expect(connected?.result.kind).toBe('success')
      expect(ctx.tools.schemas(waiting.agent).map(tool => tool.name)).toEqual(schemas.map(tool => tool.name))
      expect(ctx.tools.schemas(owner.agent)).toEqual([])
      await waiting.dispose()
    }
    await owner.dispose()
    expect(ctx.tools.schemas(owner.agent)).toEqual([])
    if (browserConfig.mode === 'attach') {
      expect(external?.exitCode).toBeNull()
      const response = await fetch(`${browserConfig.endpoint}/json/list`)
      const pages = await response.json() as { url: string }[]
      expect(pages.some(page => page.url === url)).toBe(true)
    }
  } finally {
    await ctx.fiber.dispose()
    if (external !== undefined && external.exitCode === null) external.kill('SIGTERM')
    if (exited !== undefined) await exited
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
    })
    await rm(root, { recursive: true, force: true })
  }
}
