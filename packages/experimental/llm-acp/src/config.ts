/**
 * Route constants and load-time checks that the settings schema cannot express.
 * @module
 */
import { LlmError } from '@deepseek-ai/dsh-llm'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type { Config } from './index.ts'

/** The only model id each route lists; the agent chooses its own underlying model. */
export const AGENT_MODEL = 'agent'

/**
 * Validate settings that the schema cannot express.
 * @param config - schema-validated settings.
 * @throws {LlmError} `INVALID_CONFIG` when no agent is configured, provider ids repeat or are empty, or a grace is out of range.
 */
export function assertConfig(config: Config): void {
  if (config.agents.length === 0) throw new LlmError('llm-acp: configure at least one agent', 'INVALID_CONFIG')
  const seen = new Set<string>()
  for (const route of config.agents) {
    if (route.provider.length === 0) throw new LlmError('llm-acp: an agent provider id is empty', 'INVALID_CONFIG')
    if (seen.has(route.provider)) throw new LlmError(`llm-acp: provider "${route.provider}" is configured twice`, 'INVALID_CONFIG')
    seen.add(route.provider)
  }
  for (const [key, value] of [['disposeEofGraceMs', config.disposeEofGraceMs], ['disposeGraceMs', config.disposeGraceMs]] as const) {
    if (value <= 0 || value > MAX_TIMER_DELAY_MS) {
      throw new LlmError(`llm-acp: ${key} must be positive and at most ${MAX_TIMER_DELAY_MS}`, 'INVALID_CONFIG')
    }
  }
}
