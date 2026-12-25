/** Composer model name that keeps the badge of an agent's own model out of the trigger. */
import type { ReactNode } from 'react'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelLabelOwner, ModelSelectInjected } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { AGENT_MODEL } from '../card.ts'
import css from './ModelLabel.module.css'

/** Injected badge translation. */
export type ModelLabelInjected = Pick<ModelSelectInjected, 'resolveText'>

/**
 * Render a model name as the selector does without this entry, except that the
 * entry for an agent's own model shows its badge only in the model list.
 * @param props - catalog entry, placement, and badge translation.
 * @returns the inline label.
 */
export function ModelLabel({ provider, model, placement, resolveText }: ModelLabelOwner & ModelLabelInjected): ReactNode {
  const own = model.id === AGENT_MODEL
  const { badge } = model
  const tag = badge === undefined || (own && placement !== 'option')
    ? null
    : <Tag className={css.badge} tone={badge.tone}>{resolveText(badge.text)}</Tag>
  return (
    // The agent's name is absent from the text, so the pointer reveals it.
    <span className={css.label} title={own ? `${provider.name}: ${model.name}` : undefined}>
      {placement === 'trigger' ? tag : null}
      <span className={css.name}>{model.name}</span>
      {placement === 'trigger' ? null : tag}
    </span>
  )
}
