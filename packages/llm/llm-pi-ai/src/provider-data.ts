/** Installed provider defaults for configuration surfaces. */

import type { Provider } from '@earendil-works/pi-ai'
import type { LlmConfigurableProvider } from '@deepseek-ai/dsh-llm'
import { PROVIDER_DATA } from './provider-data.generated.ts'

/**
 * Return generated display metadata without executing authentication.
 * @param provider - Installed catalog provider, possibly from a newer consumer dependency.
 * @returns Known metadata, or only a fixed public endpoint for an unrecorded provider.
 */
export function providerDefaultsOf(provider: Provider): Pick<LlmConfigurableProvider, 'nativeAuth' | 'defaultBaseURL' | 'baseURLEnv'> {
  if (provider.id === 'triple-gemini-api') {
    return {
      ...providerDefaultsOf({ ...provider, id: 'google' }),
      nativeAuth: { env: ['TRIPLE_GEMINI_API_API_KEY', 'TRIPLE_GEMINI_API_API_KEY_2', 'TRIPLE_GEMINI_API_API_KEY_3'], oauth: false },
    }
  }
  const data = PROVIDER_DATA[provider.id]
  if (provider.id === 'oathbreaker') {
    return { defaultBaseURL: 'https://oathbreaker.ai/v1', nativeAuth: { env: ['OATHBREAKER_API_KEY'], oauth: false } }
  }
  // A consumer can install a newer pi-ai within the dependency range. An
  // unrecorded provider remains configurable without guessed auth metadata.
  if (data === undefined) return provider.baseUrl && !provider.baseUrl.includes('{') ? { defaultBaseURL: provider.baseUrl } : {}
  const { env, ...endpoint } = data
  return { ...endpoint, nativeAuth: { env, oauth: provider.auth.oauth !== undefined } }
}
