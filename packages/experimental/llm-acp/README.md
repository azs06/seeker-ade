---
description: "Agent Client Protocol agents such as Claude Code, Codex, pi, and opencode as selectable model routes, for people who want the Harness Web and Desktop UI as the front end of another coding agent."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-acp

## Summary

`dsh-llm-acp` lets a Harness Session talk to an external coding agent over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). Each configured agent, such as Claude Code, Codex, pi, or opencode, registers one provider route on `ctx.llm` with one model, `agent`, which the model picker lists. A Session on that route sends what the person types to one persistent agent process, which runs its own model, tools, and context in the Session's working directory. The reply streams back as assistant text; thoughts, tool activity, and plans stream back as reasoning. Permission requests go to the Harness approval prompt by default.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Install and sign in to each agent you configure. opencode serves ACP itself (`opencode acp`); Claude Code, Codex, and pi run through their ACP adapters `@agentclientprotocol/claude-agent-acp`, `@agentclientprotocol/codex-acp`, and `pi-acp`, which use the same local sign-in as the agent's own CLI. The package does not install or sign in to any agent.

The [ADE guide](../../../docs/user/guide/ade.md) starts the Web UI with a ready overlay that also selects a lean agent mode and turns off plugins these routes do not use. In another composition, declare this package as a dependency, then add a profile patch. The following patch exposes all four agents and makes Claude Code the default model for new Sessions:

```yaml
- insert:
    - id: llm-acp
      name: '@deepseek-ai/dsh-llm-acp'
      config:
        agents:
          - provider: claude-code
            name: Claude Code
            command: npx
            args: ['-y', '@agentclientprotocol/claude-agent-acp']
          - provider: codex
            name: Codex
            command: npx
            args: ['-y', '@agentclientprotocol/codex-acp']
          - provider: pi
            name: pi
            command: npx
            args: ['-y', 'pi-acp']
          - provider: opencode
            name: opencode
            command: opencode
            args: ['acp']
- id: agent-default-model
  config:
    provider: claude-code
    model: agent
```

From a source checkout, pass the patch to the Web profile with `pnpm dsh web --patch <file>`.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `agents` | required | One route per agent; at least one, with distinct `provider` ids |
| `agents[].provider` | required | Provider id in the model picker |
| `agents[].name` | required | Display name of the route and its model |
| `agents[].command` | required | Executable that serves ACP on stdio |
| `agents[].args` | `[]` | Arguments for `command` |
| `agents[].env` | `{}` | Explicit environment, layered over the credential-scrubbed parent environment |
| `agents[].permission` | `ask` | `ask` routes each permission request to the Harness approval prompt; `allow` selects the agent's allow option; `reject` declines |
| `agents[].contextWindow` | `1000000` | Context window in tokens reported to the Harness; the agent manages its own context, so the value only keeps the Harness from compacting the stored transcript before a model switch |
| `disposeEofGraceMs` | `6000` | Time an agent gets to exit after its input closes |
| `disposeGraceMs` | `3000` | POSIX grace between SIGTERM and SIGKILL |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-llm-acp) lists every accepted field. Configuration with no agent, a repeated or empty provider id, or a grace outside the timer range fails at load.

### What you get

- **One agent process per Session and route.** The first message in a Session starts the agent in the Session's working directory and opens one ACP session; later messages continue it. Disposing the Harness agent or unloading the plugin stops the process.
- **Streamed replies.** Assistant text arrives as text. Thoughts, tool calls (`> read: Read README.md`), failed tool calls, and plans arrive as reasoning.
- **Cancellation.** Stopping a turn sends `session/cancel`; the remote session stays usable. A turn that the agent ends as cancelled on its own, for example after a declined permission request, completes normally with its text so far.
- **Switching agents.** Selecting another route in the same Session starts that agent with the earlier person and assistant text as a transcript, so one conversation can move between agents.
- **Permission prompts.** With `ask`, the Harness approval prompt names the route and the agent's tool kind and shows the agent's tool title as the reason. Without a composed approval service, `ask` declines.
- **Continuation after restart.** When a stored Session continues on a new process, the first prompt includes the earlier person and assistant text as a transcript.

### Failure and recovery

Failed turns are never retried: the route's retry policy allows no retries because the agent may already have acted on the prompt. A request without a Session, an auxiliary request such as title generation, a Session without a live agent, or input with no typed text fails with `INVALID_REQUEST` and starts no process. An agent that exits or breaks the protocol ends the turn with an error; the next message starts a new process, seeded with the transcript.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config validation, route registration, per-Session connection map, permission policy, and teardown |
| [`src/connection.ts`](src/connection.ts) | One agent process: spawn through `ctx.subprocess`, ACP handshake, serialized prompts, cancellation, and EOF-then-terminate disposal |
| [`src/translate.ts`](src/translate.ts) | Pure mapping between request messages and ACP prompts, and between ACP updates and stream chunks |

### Request mapping

The adapter splits the request at its last assistant message and sends only the person-typed user text after it. Harness-injected context messages, the system prompt, tool schemas, and images do not cross: the agent composes its own. The agent's working directory comes from `ctx.workingDirectory` for the Session's agent from `ctx.agents`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [LLM service](../../llm/llm/README.md) — adapter registration and the stream chunk contract.
- [User approval](../../interaction/user-approval/README.md) — the approval service that answers `ask` permission requests.
- [ACP subagent backend](../../subagent/subagent-acp/README.md) — one-shot delegation to an ACP agent from a Harness model.

-----

<a id="model-experience"></a>
## Model Experience

### Agent prompt

#### What the model sees

The external agent receives the text the person typed in this Session, through its own ACP session. A fresh process for a stored Session first receives a transcript paragraph that starts with `Earlier conversation in this session, for context:` and lists the earlier person and assistant text as `User:` and `Assistant:` lines. It receives no Harness system prompt, tool schema, or injected context.

#### Token effect

Each turn sends only the new typed text; the agent keeps its own history and context. A transcript seed sends the stored conversation text once.

#### KV Cache effect

Managed by the agent and its provider; the Harness adds only append-only turns to one remote session.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Tool activity is reasoning text, not Harness tool cards**: the agent's tool calls and plans render as reasoning lines; Harness tool, diff, and terminal views do not show them.
- **Text only**: images, files, and other attachments are not forwarded to the agent.
- **No agent model choice**: each route lists one model, `agent`; the agent uses its own configured model.
- **Restart continues by transcript**: a new process starts a new remote session seeded with earlier text, not the agent's own stored session.
- **Access mode maps to approval only**: under the `ask` policy, a Session approval policy of `never` (the **Full access** access mode) rejects every agent permission request without asking; the Harness sandbox mode does not reach the agent.
- **Agent environment**: each agent inherits the credential-scrubbed Harness environment, including terminal-multiplexer variables, and its own user settings and hooks; startup output such as the pi-acp startup information block appears in the first reply unless the agent's own settings disable it (`quietStartup` for pi).
- **Auxiliary requests fail**: features that call the selected model for titles or summaries fall back to their non-model behavior or fail on these routes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

- **Native tool cards and resume** would need a per-Session agent driver in `dsh-agent` instead of a model route, so ACP tool calls become Session events and `session/load` can reopen the agent's own session.

</details>
