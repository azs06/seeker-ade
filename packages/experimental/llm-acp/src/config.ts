/**
 * Route constants and load-time checks that the settings schema cannot express.
 * @module
 */
import { LlmError } from '@deepseek-ai/dsh-llm'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type { Config } from './index.ts'

/** Model id every route lists: the agent keeps the model its own settings choose. */
export const AGENT_MODEL = 'agent'

/**
 * Validate settings that the schema cannot express.
 * @param config - schema-validated settings.
 * @throws {LlmError} `INVALID_CONFIG` when no agent is configured, provider ids repeat or are empty, or a duration is out of range.
 */
export function assertConfig(config: Config): void {
  if (config.agents.length === 0) throw new LlmError('llm-acp: configure at least one agent', 'INVALID_CONFIG')
  const seen = new Set<string>()
  for (const route of config.agents) {
    if (route.provider.length === 0) throw new LlmError('llm-acp: an agent provider id is empty', 'INVALID_CONFIG')
    if (seen.has(route.provider)) throw new LlmError(`llm-acp: provider "${route.provider}" is configured twice`, 'INVALID_CONFIG')
    seen.add(route.provider)
  }
  const timers = ['disposeEofGraceMs', 'disposeGraceMs', 'cancelGraceMs', 'discoveryTimeoutMs', 'discoveryCommandsMs', 'toolAnnounceDelayMs'] as const
  for (const key of timers) {
    if (config[key] <= 0 || config[key] > MAX_TIMER_DELAY_MS) {
      throw new LlmError(`llm-acp: ${key} must be positive and at most ${MAX_TIMER_DELAY_MS}`, 'INVALID_CONFIG')
    }
  }
}
