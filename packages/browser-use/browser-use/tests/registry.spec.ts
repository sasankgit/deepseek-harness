import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it } from 'vitest'
import BrowserUseRegistry from '../src/index.ts'
import { BrowserUseProviderName } from '../src/brand.ts'

const MCP = BrowserUseProviderName('playwright-mcp')
const NATIVE = BrowserUseProviderName('stagehand')

describe('browser-use provider registration', () => {
  it('rejects a second provider and permits registration after disposal', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(BrowserUseRegistry)
      expect(ctx.browserUse.providerName).toBeUndefined()
      const dispose = ctx.browserUse.register(MCP)
      expect(ctx.browserUse.providerName).toBe(MCP)
      expect(() => ctx.browserUse.register(MCP)).toThrow('already registered')
      expect(() => ctx.browserUse.register(NATIVE)).toThrow('playwright-mcp')
      await dispose()
      expect(ctx.browserUse.providerName).toBeUndefined()
      const disposeNative = ctx.browserUse.register(NATIVE)
      await dispose()
      expect(ctx.browserUse.providerName).toBe(NATIVE)
      await disposeNative()
      expect(ctx.browserUse.providerName).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('releases a provider contribution when its plugin unloads', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(BrowserUseRegistry)
      const provider = ctx.plugin({
        name: 'test-browser-use-provider',
        inject: ['browserUse'],
        apply(ctx: Context) { ctx.browserUse.register(MCP) },
      })
      await provider
      expect(ctx.browserUse.providerName).toBe(MCP)
      await provider.dispose()
      expect(ctx.browserUse.providerName).toBeUndefined()
      ctx.browserUse.register(NATIVE)
      expect(ctx.browserUse.providerName).toBe(NATIVE)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports idle status and refuses a human refresh without a provider', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(BrowserUseRegistry)
      expect(ctx.browserUse.busy).toBe(false)
      expect(ctx.browserUse.status()).toEqual({ running: false })
      await expect(ctx.browserUse.refresh()).rejects.toThrow(RemoteError)
      await expect(ctx.browserUse.refresh()).rejects.toMatchObject({
        code: 'browser-use/unavailable',
        message: 'No browser provider is active, so there are no tool connections to refresh.',
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports the provider activity reporter through status and runs its refresh', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(BrowserUseRegistry)
      const disposeProvider = ctx.browserUse.register(MCP)
      let running = false
      let refreshed = 0
      ctx.browserUse.setActivity(() => running)
      ctx.browserUse.setRefresh(async () => {
        refreshed += 1
        return { interrupted: running }
      })
      expect(ctx.browserUse.status()).toEqual({ running: false })
      running = true
      expect(ctx.browserUse.status()).toEqual({ running: true })
      running = false
      await ctx.browserUse.refresh()
      expect(refreshed).toBe(1)
      await disposeProvider()
      await expect(ctx.browserUse.refresh()).rejects.toMatchObject({ code: 'browser-use/unavailable' })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
