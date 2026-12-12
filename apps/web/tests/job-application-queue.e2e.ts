import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { MockAdapter, textResponse, toolCallResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { launchWebScaffold } from './scaffold.ts'

const pythonAvailable = process.platform === 'win32' && spawnSync('python', ['--version'], { stdio: 'ignore' }).status === 0
const overlay = fileURLToPath(new URL('../job-application.overlay.yml', import.meta.url))

it.skipIf(!pythonAvailable)('advertises and runs the queue command before returning an empty queue without writes or a browser call', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-job-application-'))
  try {
    const localProfile = join(root, 'profile.overlay.yml')
    await writeFile(localProfile, '- insert:\n    - id: browser-use-chrome\n      name: cordis:group\n      disabled: true\n')
    const scaffold = await launchWebScaffold({ extraOverlayPath: [localProfile, overlay] })
    try {
      const helperDir = join(scaffold.workspaceCwd, 'sql_db')
      const helperPath = join(helperDir, 'applications.py')
      const helper = "import sys\nassert sys.argv[1:] == ['pending']\nprint('[]')\n"
      await mkdir(helperDir)
      await writeFile(helperPath, helper)
      const command = 'python sql_db/applications.py pending'
      const adapter = new MockAdapter([
        toolCallResponse('pending', 'pwsh', { command, description: 'List pending applications from the tracker' }),
        textResponse('The application queue is empty.'),
      ])
      scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['application-fixture'], adapter))
      const { agent } = await scaffold.ctx.agents.create({
        sessionId: SessionId('application-queue-fixture'),
        meta: { cwd: scaffold.workspaceCwd },
        agentOptions: { provider: 'application-fixture', model: 'tool-calling-fixture' },
      })
      await scaffold.ctx.agentPresets.select(agent, 'job-application')
      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Check the pending queue without editing files.' }], source: { kind: 'user' } }))
      await agent.whenIdle()

      expect(adapter.requests).toHaveLength(2)
      expect(adapter.requests[0]?.tools?.map(tool => tool.name)).toEqual(expect.arrayContaining(['pwsh', 'ask_user_question']))
      expect(adapter.requests[0]?.tools?.map(tool => tool.name)).not.toContain('write')
      expect(adapter.requests[0]?.tools?.find(tool => tool.name === 'pwsh')?.parameters).toMatchObject({
        required: expect.arrayContaining(['command', 'description']),
        properties: { command: { type: 'string' }, description: { type: 'string' }, workdir: { type: 'string' } },
      })
      expect(JSON.stringify(adapter.requests[0]?.messages)).toContain(command)
      expect(adapter.requests[1]?.messages).toEqual(expect.arrayContaining([
        expect.objectContaining({ role: 'tool', toolCallId: 'pending', content: [{ type: 'text', text: expect.stringMatching(/^\[\]\s*$/u) }] }),
      ]))
      expect(agent.session.snapshotEvents().flatMap(event => event.type === 'tool/call' ? [event.data.name] : [])).toEqual(['pwsh'])
      expect(await readFile(helperPath, 'utf8')).toBe(helper)
      expect(await readdir(helperDir)).toEqual(['applications.py'])
    } finally {
      await scaffold.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
