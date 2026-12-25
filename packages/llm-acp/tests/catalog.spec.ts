/** Settings of a model no session has used yet. */
import { describe, expect, it } from 'vitest'
import { modelSettings, type AgentOffer } from '../src/catalog.ts'
import type { ModelSettings } from '../src/options.ts'

const offer = (models: Record<string, ModelSettings>): AgentOffer =>
  ({ options: {}, models: new Map(Object.entries(models)), configured: {}, images: false, commands: [] })
const settings: ModelSettings = { effort: { current: 'low', choices: [{ id: 'low', name: 'Low' }] } }

describe('modelSettings', () => {
  it('prefers what the model reported, then the first known efforts, then none', () => {
    const known = offer({ small: {}, large: settings })
    expect(modelSettings(known, 'small')).toEqual({})
    expect(modelSettings(known, 'other')).toBe(settings)
    expect(modelSettings(offer({ small: {} }), 'other')).toEqual({})
    expect(modelSettings(offer({ agent: settings }), 'agent')).toBe(settings)
    expect(modelSettings(undefined, 'agent')).toEqual({})
  })
})
