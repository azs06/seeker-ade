/** Recompose the running profile with the same overlay the launcher reads on restart. */
import { basename } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { readProfilePatches, reconcileProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-typert-registry'
import { choices, native, preferencesFor, providerLayer, replace } from './providers.ts'
import { discoverAgents } from './discovery.ts'
import type { Candidate, Choices, ProviderView } from './types.ts'

export type { Candidate, Choices, Provider, ProviderView } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    adeProviders: AgentSettings
  }
}

export default class AgentSettings extends TypertRemoteService {
  static inject = ['profileContext', 'typert', 'agents']
  private saving = false

  constructor(ctx: Context) {
    super(ctx, 'adeProviders')
  }

  private layer() {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') {
      throw new RemoteError('ade/owner', 'Only the owner can manage providers.', {})
    }
    const { overlayPaths, home } = this.ctx.profileContext
    const base = overlayPaths.find(path => basename(path) === 'ade.overlay.yml')
    if (!base) throw new RemoteError('ade/invalid', 'Start with seeker-ade.', {})
    const forced = overlayPaths.some(path => basename(path) === 'ade-deepseek.overlay.yml')
    const layer = providerLayer(home, base, forced)
    if (!overlayPaths.includes(layer.overlay)) throw new RemoteError('ade/invalid', 'Start with seeker-ade.', {})
    return { ...layer, home, base }
  }

  /** Read the saved routes and the presets offered for restoration. */
  @Remote
  read(): Promise<ProviderView> {
    return Promise.resolve(this.layer().view)
  }

  /** Scan only on an explicit request from the owner. */
  @Remote
  discover(): Promise<Candidate[]> {
    return discoverAgents(this.layer().view.builtins)
  }

  /** Keep the last usable profile if the Loader cannot activate the edit. */
  @Remote
  async save(input: Choices, revision: string): Promise<ProviderView> {
    const { view, file, overlay, patch, home, base, persisted } = this.layer()
    if (this.saving || (this.ctx.get('agents') as { list(): { status: string }[] }).list().some(agent => agent.status === 'running')) {
      throw new RemoteError('ade/busy', 'Wait for active turns to finish.', {})
    }
    if (revision !== view.revision) throw new RemoteError('ade/stale', 'Provider settings have changed.', {})
    if (!choices.safeParse(input).success || (view.forced && !input.deepseek)) {
      throw new RemoteError('ade/invalid', 'Invalid provider settings.', {})
    }
    const deepseek = input.deepseek && (!view.forced || persisted || input.primary === native)
    const text = preferencesFor({ ...input, deepseek }, view.builtins)
    const next = providerLayer(home, base, view.forced, text)
    const apply = async (required: string[]): Promise<void> => {
      const profile = readProfilePatches('dsh', this.ctx.profileContext)
      await reconcileProfilePatches(this.ctx[Context.root], profile, 'dsh', required)
    }
    this.saving = true
    try {
      replace(overlay, next.patch)
      try {
        await apply(['llm-acp', 'agent-default-model', ...input.deepseek ? ['llm-deepseek'] : []])
        replace(file, text)
        return next.view
      } catch (error) {
        replace(overlay, patch)
        await apply([])
        throw error
      }
    } finally {
      this.saving = false
    }
  }
}
