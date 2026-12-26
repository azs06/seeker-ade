---
description: "Agent Client Protocol agents such as Claude Code, Codex, Gemini CLI, pi, and opencode as selectable model routes, for people who want the Harness Web and Desktop UI as the front end of another coding agent."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-acp

## Summary

`dsh-llm-acp` lets a Harness Session talk to an external coding agent over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). Each configured agent, such as Claude Code, Codex, or Gemini CLI, adds a route whose models appear in the model picker. The agent runs its own model, tools, and context in the Session's working directory. Its reply streams back as text, its thoughts as reasoning, and its commands, file changes, and plans as cards. Permission requests go to the Harness approval prompt by default. An agent can ask the other agents and their models for help, such as a review.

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

Install and sign in to each agent you configure. opencode (`opencode acp`) and Gemini CLI (`gemini --acp`) serve ACP themselves; Claude Code, Codex, and pi run through their ACP adapters `@agentclientprotocol/claude-agent-acp`, `@agentclientprotocol/codex-acp`, and `pi-acp`, which use the same local sign-in as the agent's own CLI. The package does not install or sign in to any agent.

The [ADE guide](../../docs/guide.md) starts the Web UI with a ready overlay that also selects a lean agent mode and turns off plugins these routes do not use. In another composition, declare this package as a dependency, then add a profile patch. The following patch exposes five agents and makes Claude Code the default model for new Sessions:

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
          - provider: gemini
            name: Gemini CLI
            command: npx
            args: ['-y', '@google/gemini-cli', '--acp']
          - provider: pi
            name: pi
            command: npx
            args: ['-y', 'pi-acp']
            toolServerDelivery: pi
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
| `agents[].toolServerDelivery` | `acp` | How the team tool server reaches the agent: `acp` offers it in `session/new`; `pi` writes a temporary pi agent directory because pi-acp ignores ACP MCP servers |
| `agents[].permission` | `ask` | `ask` routes each permission request to the Harness approval prompt; `allow` selects the agent's allow option; `reject` declines |
| `agents[].contextWindow` | `1000000` | Context window in tokens reported to the Harness; the agent manages its own context, so the value only keeps the Harness from compacting the stored transcript before a model switch |
| `disposeEofGraceMs` | `6000` | Time an agent gets to exit after its input closes |
| `disposeGraceMs` | `3000` | POSIX grace between SIGTERM and SIGKILL |
| `cancelGraceMs` | `15000` | Time an agent gets to acknowledge a cancelled turn before its process is replaced |
| `discoverModels` | `true` | Start each agent once in the background to list its models, efforts, and slash commands |
| `discoveryTimeoutMs` | `120000` | Limit on one background listing, including a first package download |
| `discoveryCommandsMs` | `2000` | How long a background listing waits for slash commands after the models arrive |
| `toolAnnounceDelayMs` | `300` | Quiet time after a tool call's last update before the call is recorded |
| `maxToolOutputChars` | `200000` | Recording limit, in characters, for one tool call's output and for its file changes |
| `teamwork` | `true` | Give each agent tools to ask the other configured agents and their models for help |
| `teamWaitMs` | `45000` | Longest time one team tool call waits for answers; agents limit how long a tool may run |

The generated [configuration catalog](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/config-catalog.md#deepseek-aidsh-llm-acp) lists every accepted field. Configuration with no agent, a repeated or empty provider id, or a time outside the timer range fails at load.

### What you get

- **One agent process per Session and route.** The first message in a Session starts the agent in the Session's working directory and opens one ACP session; later messages continue it. Disposing the Harness agent or unloading the plugin stops the process.
- **Tool cards.** Each tool call the agent reports becomes an `agent_tool` call in the Session log. The card shows a command with its output and exit code, a file change as a diff, a plan as a checklist, and other results as text. A running subagent appears as a reasoning line first, because its nested calls are recorded before it finishes.
- **Model and effort.** The picker lists the entry `agent`, which keeps the agent's own configured model, followed by the models the agent offers. Once the agent reports its configured model, the entry carries that model's name, such as **Opus 5.6**, with a **Default** badge in the list, and the composer shows the name with the configured effort. An agent that does not name the model keeps its own name there, and an effort it does not report reads **Default**. An effort list belongs to one model, and an agent reports it once that model is in use; until then, the picker shows the efforts of the first model that reported any. The first listing starts each agent once in the background, in the system's temporary directory; an agent that cannot start a session, for example because it is not signed in, keeps only the entry `agent`, and the terminal shows one warning with the reason. Other terminal output of these background agents is not shown. A dsh profile stores each agent's last list in `cache/llm-acp-catalog.json` under the Harness home, so later starts show it at once. The listing still runs once per process and replaces the stored list, or removes it when the agent cannot start; with `discoverModels: false`, nothing is stored or read.
- **Ultracode.** Claude Code has an Ultracode setting that makes it work in multi-agent workflows by default, which uses more tokens. For a model that offers it, every effort is listed a second time in combination with Ultracode, such as **High · Ultracode**; the [Seeker ADE picker](../ui-model-picker-seeker/README.md) shows these entries as one switch. The choice is part of the Session's reasoning effort, so it is stored and logged with it. Without that choice the adapter turns Ultracode off, even when Claude Code's own settings turn it on, so the picker always shows whether it runs. Whether Claude Code offers it depends on the model, the plan, and its own workflow settings.
- **Slash commands.** `/mode` lists the agent's modes, such as planning, and `/mode <name>` selects one. The agent's own commands, such as `/review`, appear in the command menu of its Sessions. A command whose name contains characters other than lowercase letters, digits, `-`, and `_` is not listed. Neither is an agent's own `/model`, because `/model` opens the Web UI's model list.
- **Images.** An agent that accepts images receives them. For other agents, the prompt names the image as unavailable.
- **Steering.** A message sent while the agent works is delivered as the next prompt within the same turn.
- **Cancellation.** Stopping a turn sends `session/cancel`; the remote session stays usable. An agent that does not acknowledge within `cancelGraceMs` is stopped, and the next message starts a new process. A turn that the agent ends as cancelled on its own, for example after a declined permission request, completes normally with its text so far.
- **Switching agents.** Selecting another route in the same Session starts that agent with the earlier person and assistant text as a transcript. Returning to a route sends it only the exchanges it missed.
- **Permission prompts.** With `ask`, the Harness approval prompt names the route and the agent's tool kind and shows the agent's tool title as the reason. The **Full access** access mode answers each request with the agent's allow option without asking; an approval policy of `never` in any other sandbox mode declines. Without a composed approval service, `ask` declines.
- **Asking other agents.** An agent that accepts HTTP tool servers gets the tools `list_agents`, `ask_agents`, and `wait_for_agents`, so a person can write "fix this, then get a review from @gpt and @fable". A name is an agent's id or name, or a model the agent itself reported: `@opus`, `@gpt`, or `@opus:opencode` when several agents offer it. A partial name prefers the model the agent currently uses, and among several agents the one configured first. The composer lists agents and their models under `@`. Each asked agent runs as its own process in the same directory, shows its finished actions as reasoning lines, and keeps its conversation for later questions while the Session's agent lives. Its work stops when the turn ends.
- **Permissions of asked agents.** The person approves each `ask_agents` call like any other tool call. Unless the call sets `may_edit`, the asked agent is told to change no file, and its requests to edit, delete, or move files are declined. Its other requests follow its own route's `permission`, and a prompt names it. An asked agent gets no team tools, so it cannot ask further agents.
- **Continuation after restart.** When the agent supports `session/resume` or `session/load`, a stored Session reopens the agent's own session. When the agent does not support it or no longer has the session, the first prompt includes the earlier person and assistant text as a transcript. A forked Session always starts from the transcript, so two Sessions never share one remote session.

### Failure and recovery

Failed turns are never retried: the route's retry policy allows no retries because the agent may already have acted on the prompt. A request without a Session, an auxiliary request such as title generation, a Session without a live agent, or input with no text or image fails with `INVALID_REQUEST` and starts no process. An agent that exits or breaks the protocol ends the turn with an error; the next message starts a new process, seeded with the transcript.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: configuration, route registration, and wiring |
| [`src/adapter.ts`](src/adapter.ts) | The `LlmAdapter`: per-Session connections, resume, permission policy, and model choices |
| [`src/connection.ts`](src/connection.ts) | One agent process: spawn through `ctx.subprocess`, ACP handshake, options, cancellation, and EOF-then-terminate disposal |
| [`src/diagnostics.ts`](src/diagnostics.ts) | Relays a Session agent's error output to the terminal without unknown-message lines |
| [`src/catalog.ts`](src/catalog.ts) | Models, efforts, modes, and commands per route, and the background listing |
| [`src/catalog-cache.ts`](src/catalog-cache.ts) | Stores each route's last offer under the Harness home and validates it on read |
| [`src/options.ts`](src/options.ts) | Reads the ACP model, effort, mode, and Ultracode selections, and lists a model's efforts |
| [`src/ultracode.ts`](src/ultracode.ts) | Effort ids that combine an effort with Ultracode, shared with the picker |
| [`src/turn.ts`](src/turn.ts) | One remote prompt divided into Harness steps |
| [`src/activity.ts`](src/activity.ts) | Merges the updates of one remote tool call or plan |
| [`src/tool.ts`](src/tool.ts) | The `agent_tool` tool, offered only to Agents on these routes |
| [`src/team.ts`](src/team.ts) | The agents one Session asked: their processes, tasks, and answers |
| [`src/team-server.ts`](src/team-server.ts) | The loopback HTTP tool server, with one secret per Session |
| [`src/team-call.ts`](src/team-call.ts) | Recognizes team tool calls by their titles |
| [`src/roster.ts`](src/roster.ts) | Finds the agent and model a name selects |
| [`src/commands.ts`](src/commands.ts) | `/mode` and the agent's own slash commands |
| [`src/translate.ts`](src/translate.ts) | Pure mapping between request messages and ACP prompts, and between ACP updates and stream chunks |
| [`src/card.ts`](src/card.ts) | Recorded call facts shared by the Host and the card |
| [`src/client/`](src/client/) | The Web card, which uses the conversation's labels and the shared diff and terminal blocks, the label of the agent's own model, and the `@` menu entries |

### Request mapping

The adapter sends the person's input since the last assistant message, preceded by a transcript of the exchanges this route has not seen. Harness-injected context messages, the system prompt, and tool schemas do not cross: the agent composes its own. The agent's working directory comes from `ctx.workingDirectory` for the Session's agent from `ctx.agents`, so a Session in a worktree runs the agent there.

### Steps and tool calls

One remote prompt spans several Harness steps. A tool call is recorded when the agent reports it as started or finished, asks permission for it, writes text after it, or sends no update for `toolAnnounceDelayMs`. The adapter then ends the step with the recorded calls as `agent_tool` calls. The Harness loop then executes them, and each execution waits for the agent's result, so the log records the arguments before the result and the approval prompt can name the recorded call. The next step continues reading the same remote prompt. Nothing is executed twice: `agent_tool` runs no command and changes no file.

The remote session id and directory are stored as the reply's replay state. The adapter resumes only when the Harness Session id and the directory both match.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [LLM service](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm/README.md) — adapter registration and the stream chunk contract.
- [User approval](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/interaction/user-approval/README.md) — the approval service that answers `ask` permission requests.
- [ACP subagent backend](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/subagent/subagent-acp/README.md) — one-shot delegation to an ACP agent from a Harness model.

-----

<a id="model-experience"></a>
## Model Experience

### Agent prompt

#### What the model sees

The external agent receives the text and images the person entered in this Session, through its own ACP session. An agent that missed earlier exchanges first receives a transcript paragraph that starts with `Earlier conversation in this session, for context:` and lists the missed person and assistant text as `User:` and `Assistant:` lines. It receives no Harness system prompt, tool schema, or injected context.

#### Token effect

Each turn sends only the new input; the agent keeps its own history and context. A transcript seed sends the stored conversation text once.

#### KV Cache effect

Managed by the agent and its provider; the Harness adds only append-only turns to one remote session.

### Team tools

#### What the model sees

The external agent sees a tool server named `teammates` with three tools and a short instruction that a name such as `@opus` is an agent or model, not a file. Most agents receive it in `session/new`; pi-acp ignores ACP tool servers, so its route uses `toolServerDelivery: pi` to mirror the user's pi agent directory in a temporary one and add `teammates` to its copied `mcp.json`. An asked agent receives a sentence that names the asking agent and says whether it may change files, followed by the task. The asking agent receives one section per answer, each up to `maxToolOutputChars` characters.

#### Token effect

The tool definitions join the external agent's own tool list. Each asked agent uses tokens of its own account.

#### KV Cache effect

Managed by each agent and its provider.

### Recorded tool calls

#### What the model sees

A Harness model that continues a conversation an agent worked in sees each agent call as an `agent_tool` call with its kind, title, command, and paths, and its output, changed file names, or plan as the result. `agent_tool` itself is offered only while the Session uses one of these routes.

#### Token effect

Each recorded call adds its arguments and output, up to `maxToolOutputChars` characters, to requests of a Harness model in the same Session. The external agent does not receive them.

#### KV Cache effect

Calls append to the history. Selecting a Harness model removes `agent_tool` from its tool list.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Read-only is a request**: an agent whose own settings let it edit without asking can still change files while it reviews.
- **Images only**: files and other attachments are not forwarded; mention a path instead, and the agent reads it.
- **Configured choices of the latest new session**: a project whose agent settings choose another model or effort changes the name and effort shown for the entry `agent` in every Session.
- **Efforts of an unused model are a guess**: until a model has been used, the picker offers it the efforts and Ultracode of another model of the same agent. A choice the model does not accept is left out of the request and logged as a warning.
- **`/mode` is not stored**: after a restart, the agent starts in its own default mode.
- **No context reading**: the agent's token and context usage is not shown.
- **Flat subagents**: calls a subagent makes appear beside its card, not inside it.
- **Group titles need this checkout**: the published `seeker-ade` package runs the released `dsh-client-ui-chat`, which titles a collapsed group of agent calls **Called tools** instead of naming the work.
- **Access mode maps to approval only**: the Harness sandbox mode does not reach the agent; its own sandbox and permission settings decide what it may do without asking.
- **Agent environment**: each agent inherits the credential-scrubbed Harness environment, including terminal-multiplexer variables, and its own user settings and hooks; startup output such as the pi-acp startup information block appears in the first reply unless the agent's own settings disable it (`quietStartup` for pi).
- **Unknown Claude Code messages are hidden**: the Claude Code adapter logs `Unexpected case: {…}` for each message type it does not know, several times per turn. These lines are left out of the terminal; all other error output of a Session's agent is shown unchanged.
- **Auxiliary requests fail**: features that call the selected model for titles or summaries fall back to their non-model behavior or fail on these routes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

- **Adapter differences**: agents refine a tool call's title and arguments after announcing it, which is why the adapter waits `toolAnnounceDelayMs`. The scripted agent in [`tests/fake-coding-agent.ts`](tests/fake-coding-agent.ts) reproduces these sequences without a model.

</details>
