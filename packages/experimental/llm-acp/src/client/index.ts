/** Conversation card for the tool calls an external agent runs. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { AGENT_TOOL } from '../card.ts'
import { AgentToolCard } from './AgentToolCard.tsx'

/** Required services: the UI slot registry. */
export const inject = ['slots']

/**
 * Render `agent_tool` calls with the conversation's own labels, so an agent's
 * work reads like the Harness's native tools.
 * @param ctx - Client root context.
 */
export function apply(ctx: Context): void {
  ctx.slots.inject('tool.call.toolview', () =>
    ctx.slots.register({ name: 'tool.call.toolview', key: AGENT_TOOL, locale: 'conversation' }, AgentToolCard))
}
