import { describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { unsupportedInbox, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { compactChromeSnapshotResult, runChromeToolCall } from '../src/mcp.ts'

describe('Chrome DevTools snapshot compaction', () => {
  it('keeps controls, headings, validation, and bounded option summaries', () => {
    const compacted = compactChromeSnapshotResult('take_snapshot', {
      content: [{
        type: 'text',
        text: [
          'uid=1 heading "Apply"',
          'uid=2 button "Upload Resume" value="ready" required disabled',
          'uid=3 StaticText "decorative copy"',
          ...Array.from({ length: 9 }, (_, index) => `- option "Choice ${index + 1}" [uid=option_${index + 1}]`),
          '! Email is required',
          'footer',
          '  uid=4 link "Privacy"',
        ].join('\n'),
      }],
    }) as { content: Array<{ text: string }> }

    expect(compacted.content[0]!.text).toContain('heading "Apply"')
    expect(compacted.content[0]!.text).toContain('2 button "Upload Resume" = ready [required, disabled]')
    expect(compacted.content[0]!.text).toContain('options (9): option_1 "Choice 1" | option_2 "Choice 2" | option_3 "Choice 3"')
    expect(compacted.content[0]!.text).toContain('! Email is required')
    expect(compacted.content[0]!.text).not.toContain('decorative copy')
    expect(compacted.content[0]!.text).not.toContain('Privacy')
  })

  it('caps all snapshot text blocks together and leaves other tools unchanged', () => {
    const result = {
      content: [
        { type: 'text', text: Array.from({ length: 1200 }, (_, index) => `uid=${index} button "A"`).join('\n') },
        { type: 'text', text: 'second block should be truncated' },
      ],
    }
    const compacted = compactChromeSnapshotResult('take_snapshot', result) as typeof result
    const totalChars = compacted.content.reduce((total, block) => total + Array.from(block.text).length, 0)
    expect(totalChars).toBeLessThanOrEqual(6000)
    expect(compactChromeSnapshotResult('click', result)).toBe(result)
  })
})

describe('Chrome dropdown interaction', () => {
  const session = Session.create(SessionId('dropdown-test'))
  const agent: Agent = {
    id: session.id, session, ctx: new Context(), options: {}, status: 'idle',
    model: unsupportedModel(), inbox: unsupportedInbox(),
    send() {}, followup() {}, inject() {}, cancel() {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }

  it('preserves the target page and returns full verbose evidence or snapshot errors', async () => {
    const error = { isError: true, content: [{ type: 'text', text: 'Page is no longer open' }] }
    const snapshot = { content: [{ type: 'text', text: 'uid=3 StaticText "Posting details"\nuid=4 button "Apply"' }] }
    const invoke = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      expect(name).toBe('take_snapshot')
      return args.pageId === 7 ? snapshot : error
    }
    const snapshotFor = (args: Record<string, unknown>): Promise<unknown> =>
      runChromeToolCall('take_snapshot', args, agent, 'N:/site', invoke, new WeakMap(), new WeakMap())

    expect(await snapshotFor({ pageId: 7 })).toEqual({ content: [{ type: 'text', text: '4 button "Apply" = ' }] })
    expect(await snapshotFor({ pageId: 7, verbose: true })).toBe(snapshot)
    expect(await snapshotFor({ pageId: 8 })).toBe(error)
  })

  it('recovers a failed fill by selecting a matching visible option and verifying it', async () => {
    const calls: string[] = []
    const invoke = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      calls.push(name)
      expect(args.pageId).toBe(7)
      if (name === 'fill') return { isError: true, content: [{ type: 'text', text: 'Cannot fill custom combobox' }] }
      if (name === 'take_snapshot' && calls.filter(item => item === name).length === 1) {
        return { content: [{ type: 'text', text: '- option "Job portal" [uid=9_3]\n- option "Social media" [uid=9_4]' }] }
      }
      if (name === 'take_snapshot') return { content: [{ type: 'text', text: 'uid=industry combobox "Industry" value="Job portal"' }] }
      return { content: [{ type: 'text', text: 'clicked' }] }
    }
    const result = await runChromeToolCall('fill', { pageId: 7, uid: 'industry', value: 'Job Portal' }, agent, 'N:/site', invoke,
      new WeakMap(), new WeakMap())

    expect(calls).toEqual(['fill', 'click', 'take_snapshot', 'click', 'take_snapshot'])
    expect((result as { content: Array<{ text: string }> }).content[0]!.text).toBe('Selected "Job portal"')
  })

  it('uses the option uid when fill changes a custom combobox text without selecting an option', async () => {
    const calls: string[] = []
    const invoke = async (name: string): Promise<unknown> => {
      calls.push(name)
      if (name === 'take_snapshot' && calls.filter(item => item === name).length === 1) {
        return { content: [{ type: 'text', text: 'uid=industry combobox "Industry" value="Job portal"' }] }
      }
      if (name === 'take_snapshot' && calls.filter(item => item === name).length === 2) {
        return { content: [{ type: 'text', text: '- option "Job portal" [uid=9_3]' }] }
      }
      if (name === 'take_snapshot') return { content: [{ type: 'text', text: 'uid=industry combobox "Industry" value="Job portal"' }] }
      return { content: [{ type: 'text', text: 'ok' }] }
    }
    const result = await runChromeToolCall('fill', { uid: 'industry', value: 'Job portal' }, agent, 'N:/site', invoke,
      new WeakMap(), new WeakMap())

    expect(calls).toEqual(['fill', 'take_snapshot', 'click', 'take_snapshot', 'click', 'take_snapshot'])
    expect((result as { content: Array<{ text: string }> }).content[0]!.text).toBe('Selected "Job portal"')
  })

  it('appends visible option uids after clicking a combobox', async () => {
    let snapshots = 0
    const invoke = async (name: string): Promise<unknown> => {
      if (name !== 'take_snapshot') return { content: [{ type: 'text', text: 'clicked' }] }
      snapshots++
      return { content: [{ type: 'text', text: snapshots === 1
        ? 'uid=industry combobox "Industry"'
        : '- option "Job portal" [uid=9_3]\n- option "Social media" [uid=9_4]' }] }
    }
    const result = await runChromeToolCall('click', { uid: 'industry' }, agent, 'N:/site', invoke,
      new WeakMap(), new WeakMap())

    expect((result as { content: Array<{ text: string }> }).content.at(-1)?.text)
      .toBe('Opened. Options: 9_3 "Job portal" | 9_4 "Social media"')
  })

  it('returns STOP after the third click on the same uid in one task', async () => {
    const budgets = new WeakMap<Agent, Map<string, { calls: number; failures: number }>>()
    const invoke = async (name: string): Promise<unknown> => name === 'take_snapshot'
      ? { content: [{ type: 'text', text: 'uid=next textbox "Next"' }] }
      : { content: [{ type: 'text', text: 'clicked' }] }
    let result: unknown
    for (let call = 0; call < 3; call++) {
      result = await runChromeToolCall('click', { uid: 'next' }, agent, 'N:/site', invoke, budgets, new WeakMap())
    }
    expect((result as { content: Array<{ text: string }> }).content.at(-1)?.text)
      .toContain('STOP: ask the user to set this field manually and continue with the other fields.')
  })

  it('returns STOP after two failed fills of the same uid', async () => {
    const budgets = new WeakMap<Agent, Map<string, { calls: number; failures: number }>>()
    const invoke = async (name: string): Promise<unknown> => name === 'fill'
      ? { isError: true, content: [{ type: 'text', text: 'fill failed' }] }
      : name === 'take_snapshot'
        ? { content: [{ type: 'text', text: 'uid=industry combobox "Industry"' }] }
        : { content: [{ type: 'text', text: 'clicked' }] }
    await runChromeToolCall('fill', { uid: 'industry', value: 'Finance' }, agent, 'N:/site', invoke, budgets, new WeakMap())
    const result = await runChromeToolCall('fill', { uid: 'industry', value: 'Finance' }, agent, 'N:/site', invoke, budgets, new WeakMap())
    expect((result as { content: Array<{ text: string }> }).content.at(-1)?.text)
      .toBe('STOP: ask the user to set this field manually and continue with the other fields.')
  })

  it('loads a matching domain note once per Session and caps it at 40 lines', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'browser-notes-'))
    try {
      await mkdir(join(cwd, 'control'))
      await writeFile(join(cwd, 'control', 'example.com.txt'), Array.from({ length: 45 }, (_, index) => `line ${index + 1}`).join('\n'))
      const loaded = new WeakMap<Agent, Set<string>>()
      const invoke = async (): Promise<unknown> => ({ content: [{ type: 'text', text: 'navigated' }] })
      const first = await runChromeToolCall('navigate_page', { url: 'https://example.com/jobs' }, agent, cwd, invoke,
        new WeakMap(), loaded)
      const second = await runChromeToolCall('navigate_page', { url: 'https://example.com/other' }, agent, cwd, invoke,
        new WeakMap(), loaded)
      const firstText = (first as { content: Array<{ text: string }> }).content.at(-1)!.text
      const secondTexts = (second as { content: Array<{ text: string }> }).content.map(block => block.text).join('\n')
      expect(firstText).toContain('line 40')
      expect(firstText).not.toContain('line 41')
      expect(secondTexts).not.toContain('Site notes (example.com)')
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  })
})
