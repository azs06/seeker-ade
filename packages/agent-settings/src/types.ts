/** Owner-visible ACP settings. Credentials stay in the agent's own store. */
import type {} from '@deepseek-ai/dsh-typert-protocol'

export interface Provider {
  provider: string
  name: string
  command: string
  args: string[]
  enabled: boolean
}

export interface Candidate {
  agent: Provider
  path: string
}

export interface Choices {
  agents: Provider[]
  deepseek: boolean
  primary: string
}

export interface ProviderView extends Choices {
  revision: string
  forced: boolean
  builtins: Provider[]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'ade/owner': Record<string, never>
    'ade/busy': Record<string, never>
    'ade/invalid': Record<string, never>
    'ade/stale': Record<string, never>
  }
}
