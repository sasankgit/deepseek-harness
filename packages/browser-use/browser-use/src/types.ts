/**
 * Wire types of the generated `browserUse` Remote namespace: the human
 * Refresh-tools status read and refresh. Client-safe: no Host imports.
 * @module @deepseek-ai/dsh-browser-use/types
 */

/** Answer of one `browserUse.status` read. */
export interface BrowserUseStatus {
  /** Whether a browser action is mid-flight in the active provider. */
  readonly running: boolean
}

/** Receipt after the registry refreshed the active provider's browser tools. */
export interface BrowserUseRefreshValue {
  /** Whether a browser action was mid-flight and was interrupted by the refresh. */
  readonly interrupted: boolean
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** No browser-use provider is mounted, so there is nothing to refresh. */
    'browser-use/unavailable': Record<never, never>
  }
}
