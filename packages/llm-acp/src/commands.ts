/**
 * Slash commands for external agents: `/mode`, and the commands the agent
 * itself advertises, forwarded to it as ordinary input.
 * @module @deepseek-ai/dsh-llm-acp/commands
 */
import type { AvailableCommand } from '@agentclientprotocol/sdk'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { AcpAgentAdapter } from './adapter.ts'
import { followRoute } from './tool.ts'

/** Names the Harness composer can address; agents may also offer names such as `plugin:command`. */
const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u

/**
 * Commands the Web client adds to the composer itself, so `commands.list` does
 * not show them. The composer lists no commands at all when an agent's command
 * has the same name.
 */
const CLIENT_COMMANDS = ['model']

/** Forward one advertised command as the person's own message. */
function forwarded({ name, description, input }: AvailableCommand): CommandDefinition {
  return {
    name,
    description: description.trim() === '' ? `Run /${name} in the agent` : description,
    ...input === undefined || input === null || input.hint.trim() === '' ? {} : { input: { hint: input.hint } },
    handler: ({ agent, rawInput }) => {
      agent.followup(createUserMessage({ content: [{ type: 'text', text: `/${name}${rawInput}` }], source: { kind: 'user' } }))
      return { kind: 'success' }
    },
  }
}

/** List or choose the agent's mode. */
function modeCommand(adapter: AcpAgentAdapter): CommandDefinition {
  return {
    name: 'mode',
    description: 'Show or choose the agent\'s mode, such as planning',
    input: { hint: '[mode]' },
    handler: async ({ agent, rawInput }) => {
      const provider = agent.model.current()?.provider
      const choices = adapter.serves(provider) ? adapter.offer(provider)?.options.mode?.choices ?? [] : []
      if (!adapter.serves(provider) || choices.length === 0) {
        return { kind: 'error', text: 'This agent has not offered any modes. Send it a message first, or choose another agent.' }
      }
      const wanted = rawInput.trim().toLowerCase()
      if (wanted === '') {
        const current = adapter.modeOf(provider, agent.id)
        const lines = choices.map(choice => `${choice.id === current ? '●' : '○'} ${choice.id} — ${choice.description ?? choice.name}`)
        return { kind: 'success', text: lines.join('\n') }
      }
      const choice = choices.find(item => item.id.toLowerCase() === wanted || item.name.toLowerCase() === wanted)
      if (choice === undefined) return { kind: 'error', text: `Unknown mode "${wanted}". Choose one of: ${choices.map(item => item.id).join(', ')}` }
      try {
        await adapter.setMode(provider, agent.id, choice.id)
      } catch (error: unknown) {
        return { kind: 'error', text: `The agent did not switch modes: ${errorMessage(error)}` }
      }
      return { kind: 'success', text: `Mode: ${choice.name}` }
    },
  }
}

/**
 * Offer `/mode` and each agent's own commands to the agents on its route.
 * @param ctx - plugin scope with `commands` and `agents`.
 * @param adapter - adapter owning the offers and modes.
 */
export function installCommands(ctx: Context, adapter: AcpAgentAdapter): void {
  const mode = modeCommand(adapter)
  const installed = new WeakMap<Agent, { readonly key: string; readonly dispose: () => void }>()
  const refresh = (agent: Agent): void => {
    const provider = agent.model.current()?.provider
    const served = adapter.serves(provider)
    const commands = served ? adapter.offer(provider)?.commands ?? [] : []
    const key = served ? JSON.stringify([provider, commands]) : ''
    const previous = installed.get(agent)
    if ((previous?.key ?? '') === key) return
    previous?.dispose()
    installed.delete(agent)
    if (!served) return
    // Registering through the agent's own scope hides these commands from every other agent.
    const fiber = agent.ctx.inject(['commands'], (scope) => {
      const taken = new Set([...CLIENT_COMMANDS, ...scope.commands.list(agent).map(command => command.name)])
      for (const definition of [mode, ...commands.map(forwarded)]) {
        if (!COMMAND_NAME.test(definition.name) || taken.has(definition.name)) continue
        taken.add(definition.name)
        scope.effect(() => scope.commands.register(definition), `llm-acp.${definition.name}`)
      }
    })
    installed.set(agent, { key, dispose: () => { void fiber.dispose() } })
  }
  followRoute(ctx, refresh)
  ctx.effect(() => adapter.onOfferChange((provider) => {
    for (const agent of ctx.agents.list()) {
      if (agent.model.current()?.provider === provider) refresh(agent)
    }
  }), 'llm-acp.command-offers')
  ctx.effect(() => () => {
    for (const agent of ctx.agents.list()) installed.get(agent)?.dispose()
  }, 'llm-acp.commands')
}
