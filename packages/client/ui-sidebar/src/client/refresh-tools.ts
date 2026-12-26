/** Shared Refresh-tools button behavior: busy confirmation, pending latch, and the failure toast. */
import { useState } from 'react'
import type { SidebarRootInjected } from './contract/slots.ts'

interface RefreshToolsOptions {
  /** Injected status read; a rejected read counts as not busy. */
  readonly browserToolsRunning: SidebarRootInjected['browserToolsRunning']
  /** Injected refresh; a rejection becomes the failure toast. */
  readonly refreshBrowserTools: SidebarRootInjected['refreshBrowserTools']
  /** Resolved confirmation question shown while a browser action is running. */
  readonly confirmCopy: string
  /** Resolved failure lead shown before the error message. */
  readonly failedCopy: string
}

/** State and handler one Refresh-tools button renders from. */
export interface RefreshTools {
  /** Whether a refresh is running; the button disables. */
  readonly pending: boolean
  /** Complete failure text to show, or null while none is showing. */
  readonly failure: string | null
  /** Per-failure sequence, keying the toast so a repeated failure replays it. */
  readonly failureKey: number
  /** Run one refresh: confirm a running action, refresh, and surface failures. */
  readonly refresh: () => void
  /** Clear the failure once the toast finished. */
  readonly clearFailure: () => void
}

/** Message text of one caught refresh failure. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Drive one Refresh-tools button. A rejected status read defers to the
 * refresh's own failure report, so the button still surfaces the Host's
 * definitive error (for example a missing browser provider) exactly once.
 * @param options - injected backend calls and the resolved copy strings.
 * @returns the pending latch, failure toast state, and the click handler.
 */
export function useRefreshTools(options: RefreshToolsOptions): RefreshTools {
  const { browserToolsRunning, refreshBrowserTools, confirmCopy, failedCopy } = options
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [failureKey, setFailureKey] = useState(0)
  const refresh = (): void => {
    if (pending) return
    void (async () => {
      setPending(true)
      try {
        const running = await browserToolsRunning().catch(() => false)
        if (running && !window.confirm(confirmCopy)) return
        await refreshBrowserTools()
      } catch (error) {
        setFailure(`${failedCopy}: ${messageOf(error)}`)
        setFailureKey(key => key + 1)
      } finally {
        setPending(false)
      }
    })()
  }
  return {
    pending,
    failure,
    failureKey,
    refresh,
    clearFailure: () => { setFailure(null) },
  }
}
