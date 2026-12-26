/**
 * Exclusive named registration for the browser-use capability, plus the
 * human-facing `browserUse` Remote namespace: the Refresh-tools status read
 * and refresh over the active provider.
 * @module @deepseek-ai/dsh-browser-use
 */

import { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { BrowserUseProviderName } from './brand.ts'
import type { BrowserUseRefreshValue, BrowserUseStatus } from './types.ts'

export type { BrowserUseRefreshValue, BrowserUseStatus } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    browserUse: BrowserUseRegistry
  }
}

/** Owns one optional provider registration in the shared browser-use service. */
export class BrowserUseRegistry extends TypertRemoteService {
  private registration: BrowserUseProviderName | undefined
  private refreshOperation: (() => Promise<BrowserUseRefreshValue>) | undefined
  private activityReporter: (() => boolean) | undefined

  constructor(ctx: Context) {
    super(ctx, 'browserUse')
  }

  /** Name of the registered provider, including while its resources are closing. */
  get providerName(): BrowserUseProviderName | undefined {
    return this.registration
  }

  /**
   * Reserve the sole provider slot until the contribution is disposed.
   * A second registration fails even when it repeats the current name. Providers
   * must stop their tools and await owned work before releasing this registration.
   * @param name - provider-owned name used in registration diagnostics.
   * @returns the effect disposer for this exact registration.
   */
  register(name: BrowserUseProviderName): () => Promise<void> {
    if (this.registration !== undefined) {
      throw new Error(`browser use provider "${this.registration}" is already registered`)
    }
    return this.ctx.effect(() => {
      this.registration = name
      return () => {
        this.refreshOperation = undefined
        this.activityReporter = undefined
        this.registration = undefined
      }
    }, 'browserUse.register()')
  }

  /**
   * Install the active provider's refresh operation, replacing any prior one. The
   * provider replaces its browser tool connections according to its ownership mode.
   * @param refresh - the provider's refresh operation.
   */
  setRefresh(refresh: () => Promise<BrowserUseRefreshValue>): void {
    this.refreshOperation = refresh
  }

  /**
   * Install the active provider's activity reporter, replacing any prior one.
   * @param report - reads whether a browser action is mid-flight in the provider.
   */
  setActivity(report: () => boolean): void {
    this.activityReporter = report
  }

  /** Whether a browser action is mid-flight in the active provider; false with no reporter. */
  get busy(): boolean {
    return this.activityReporter?.() ?? false
  }

  /**
   * Read the Refresh-tools status on a human's behalf.
   * @returns whether a browser action is mid-flight in the active provider.
   */
  @Remote('status')
  status(): BrowserUseStatus {
    return { running: this.busy }
  }

  /**
   * Refresh the active browser provider's tool connections on a human's behalf.
   * @returns whether a browser action was interrupted.
   * @throws {@link RemoteError} code `browser-use/unavailable` when no provider is registered.
   */
  @Remote('refresh')
  async refresh(): Promise<BrowserUseRefreshValue> {
    const refresh = this.refreshOperation
    if (this.registration === undefined || refresh === undefined) {
      throw new RemoteError(
        'browser-use/unavailable',
        'No browser provider is active, so there are no tool connections to refresh.',
        {},
      )
    }
    return refresh()
  }
}

export default BrowserUseRegistry
