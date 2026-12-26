# Use the Web UI with external coding agents

## Summary

The [ADE overlay](../overlays/ade.overlay.yml) turns the `web` profile into a front end for coding agents that speak the Agent Client Protocol (ACP). Claude Code, Codex, Gemini CLI, pi, and opencode appear in the model picker. New Sessions start with Claude Code and the lean **ADE** mode. The Seeker ADE name and dolphin mark replace the official brand, and plugins for direct model providers, DeepSeek accounts, uploads, telemetry, and the Harness agent's own tools are turned off; an opt-in second overlay brings back DeepSeek Harness's own agent with a DeepSeek API key. Each agent runs its own model, tools, and context in the Session's working directory; the Web UI shows its replies, commands, and file changes, asks you to approve its permission requests, and keeps the conversation. You can start a Session in its own Git worktree and review its changes and pull requests.

## Table of Contents

- [Prepare the agents](#prepare-the-agents)
- [Start the Web UI](#start-the-web-ui)
- [Use it from another device](#use-it-from-another-device)
- [Work with agents](#work-with-agents)
- [What the overlay turns off](#what-the-overlay-turns-off)
- [Add the DeepSeek agent](#add-the-deepseek-agent)
- [Further Exploration](#further-exploration)

-----

<a id="prepare-the-agents"></a>
## Prepare the agents

Install and sign in to each agent you want to use, through its own CLI. opencode serves ACP itself, so its `opencode` command must be on `PATH`. The overlay starts Gemini CLI and the ACP adapters of Claude Code, Codex, and pi with `npx`, so they also need Node.js and npm; each adapter uses the same sign-in as the agent's own CLI. At launch, the Web UI starts each agent once in the background to list its models; it sends no prompt. An agent you do not install fails only when you select it. The overlay configures these four agents because they were tested with it; any other agent that speaks ACP can be added as another `agents` entry. Listing an agent does not imply endorsement by or affiliation with its maker.

Each agent also reads its own settings. For example, a Claude Code permission mode of `auto` lets it edit files without asking the Web UI.

<a id="start-the-web-ui"></a>
## Start the Web UI

Run the published package with Node.js 24.22.3 or later:

```sh
npx seeker-ade
```

`npx seeker-ade` starts a released DeepSeek Harness with the overlay and Seeker ADE's plugins; `npx seeker-ade --deepseek` also applies the [DeepSeek overlay](#add-the-deepseek-agent). From a source checkout, build once, then start the same package:

```sh
pnpm run build
pnpm seeker
```

Both commands run `dsh web` with the overlay and keep Sessions, sign-ins, and profiles in `~/.seeker`, apart from a DeepSeek Harness installation in `~/.dsh`. The overlay also creates the first Workspace in `Documents/seeker-ade/default-workspace` instead of `Documents/deepseek-harness`. Set `DSH_HOME` to use another folder. Arguments after either command go to `dsh web`, for example `pnpm seeker --port 3091 --no-open`. The browser tab shows **Seeker ADE**; an installed Web app keeps DeepSeek Harness's name and icons.

<a id="use-it-from-another-device"></a>
## Use it from another device

Seeker ADE normally answers only on the computer that runs it. To open it to your other devices, go to **Settings** > **Remote connection** and turn on one or both switches under **Network access**. They take effect at once and stay on after a restart.

- **Tailscale** serves `https://<computer>.<tailnet>.ts.net/` to your tailnet through [Tailscale Serve](https://tailscale.com/kb/1312/serve), which encrypts the connection. It needs Tailscale running on both devices, with MagicDNS on. If HTTPS is off for your tailnet, Settings shows a Tailscale link that turns it on, and Seeker ADE continues afterwards. On Linux, Tailscale may first ask you to run `sudo tailscale set --operator=$USER`. Seeker ADE does not use Tailscale Funnel, which would publish it on the internet.
- **Local network** serves `http://<address>:3080/` on your local network. The connection is not encrypted, so others on the network could read the sign-in and your work; use it only on a network you trust. Allow the connection if the firewall asks. After joining another network, turn the switch off and on.

To sign in a device, let it scan the QR code on the same page, or open the address on the device, choose **Request to pair**, and approve the matching code in Settings. With both switches on, the QR code uses the local network address, so pair Tailscale devices with the code. The page also signs devices out.

To open an address for a single run, start with an option instead. Settings then shows its switch as on and locked:

```sh
npx seeker-ade --tailscale
npx seeker-ade --lan
```

`pnpm seeker` accepts the same options. If another service already uses port 443 on your tailnet name, choose a port, for example `--tailscale=8443`. With several networks, name the address of this computer, for example `--lan=192.168.1.5`. With an option, adding a Workspace uses a folder list in the page; with only the switches, it can open the folder dialog of the computer that runs Seeker ADE.

A signed-in device has full access: it can run agents, commands, and terminals as you. Closing Seeker ADE closes both addresses. For your own proxy or certificate, use `--host`, `--public-url`, and `--tls-cert` as in [public deployments](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/public-deployments.md); they lock the switches and cannot be combined with `--tailscale` or `--lan`.

<a id="work-with-agents"></a>
## Work with agents

Open **Settings → Agents & providers** to choose the default for new Sessions. External agents always use **ADE**. The label above the composer shows the active mode. The model you choose before your first message determines which tools the Session loads.

- **Disable** an agent to take it out of the picker while keeping its configuration. **Remove** deletes a custom entry. You can restore a built-in agent from the same panel. These actions leave the CLI, its sign-in and your Session history intact.
- **Auto-discover** scans executable names on the ADE host’s `PATH` when you click it. It recognizes the built-in CLIs, Antigravity (`agy`), Kiro CLI, Mistral Vibe and commands ending in `-acp`. The scan runs no commands and leaves your settings unchanged. Review the path and arguments before saving. A match alone cannot confirm ACP support or sign-in. Built-ins keep their configured launch commands, including adapters started by `npx`.
- **Add provider** connects a local ACP agent. Give it a display name, a unique lowercase ID, an executable and one argument per line. For example, enter `opencode` as the command and `acp` as its only argument. Model discovery can run the command on this computer. Use trusted commands and keep secrets out of the arguments.
- **Save changes** applies the draft once active turns have finished. Keep at least one provider enabled. The owner’s choices live in `ade-providers.json` under `DSH_HOME` (normally `~/.seeker`). Explicit command-line patches take precedence. If you disable a Session’s current provider, select another model or re-enable that provider.

- **Choose an agent.** Pick Claude Code, Codex, Gemini CLI, pi, or opencode in the model picker. The first entry uses the model and effort configured in the agent's own settings, and the composer shows them, for example **Opus 5.6 High**. An agent that does not report them shows its own name or **Default** instead. The agent's other models and reasoning efforts follow once it is installed and signed in.
- **Turn on Ultracode.** With Claude Code, the picker shows an **Ultracode** switch below the reasoning efforts of models that offer it. While it is on, Claude Code works in multi-agent workflows by default, which uses more tokens. The setting is saved with the Session, and the switch takes precedence over Claude Code's own setting.
- **Find a model quickly.** The [model picker](../packages/ui-model-picker-seeker/README.md) shows agents on the left, the agent's models in the middle, and the reasoning efforts of the model in use on the right. Star the models you use often to keep them under the star at the top left. While the picker is open, Ctrl+1 to Ctrl+9 (Cmd on macOS) choose a listed model.
- **Ask another agent.** Tell the agent you work with whom to ask, for example "Fix the login bug, then get a review from @gpt and @fable". It asks them itself and continues with their answers. Type `@` to find an agent, or `@` and part of a model name to find a model; the names come from each installed and signed-in agent. The asked agents work in the same directory and change no files unless you ask for that. pi can be asked but cannot ask others. The [agent reference](../packages/llm-acp/README.md#use-this-package) describes names and permissions.
- **Approve requests.** When an agent asks before running a command or writing a file, the Web UI shows **Reject** and **Allow once**. The agent decides how to continue after a rejection; when it ends the turn as cancelled, the turn completes normally with its text so far.
- **Choose the access mode.** The access mode controls only how the agent's permission requests are answered: **Workspace Write** shows each request for approval, and **Full access** allows every request without asking. The agent's own sandbox and permission settings decide what it may do without asking.
- **Switch agents.** Selecting another agent in the same Session starts it with the earlier conversation as a transcript, so it can continue the work.
- **Restart.** After the Web UI restarts, the next message reopens the agent's own session when the agent supports it; otherwise the agent receives the earlier conversation as a transcript.
- **Read tool activity.** Commands, file changes, and plans appear as cards; expand one to see the output, the diff, or the checklist.
- **Use slash commands.** `/mode` lists the agent's modes, such as planning, and `/mode <name>` selects one. The agent's own commands appear in the same menu.
- **Attach images.** Images reach agents that accept them. For other files, mention the path in the message.
- **Steer.** A message sent while the agent works is delivered when its current reply ends, within the same turn.

### Worktrees and pull requests

The overlay turns on the change request panel that DeepSeek Harness offers as an optional plugin. In a Git workspace, check **New worktree** above the composer before the first message to give the Session its own checkout and branch. The Session panel shows the branch, local changes, and pull requests, and **Code review** in the sidebar lists the pull requests of your repositories. GitHub status needs the `gh` command, signed in; run `gh auth login`. On Linux, the panel reads Git through the `bwrap` sandbox helper, so install the `bubblewrap` package if the panel reports that Git information could not be read. The [panel reference](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/client-ui-forge/README.md#use-this-package) describes each control.

Sessions created before you added the overlay keep their mode and continue to work. Without the overlay, Sessions created in ADE mode keep their history but cannot send messages until the overlay is added again.

<a id="what-the-overlay-turns-off"></a>
## What the overlay turns off

| Group | Rows |
|---|---|
| Preset chooser and preset editor | `ui-agent-preset` |
| Direct model providers and the **Models** settings page | `llm-pi-ai`, `llm-deepseek`, `llm-deepseek-account`, `deepseek-llm-api-extensions`, `ui-settings-models` |
| DeepSeek account, chat import, and web search | `deepseek-account`, `deepseek-auth`, `deepseek-chat-import`, `ui-settings-account`, `ui-account-notifications`, `web-search-deepseek`, `web-deepseek-api`, `ui-settings-web-search` |
| Message feedback, uploads, and telemetry | `message-feedback`, `ui-message-feedback`, `session-log-deepseek`, `plugin-package-inventory-deepseek`, `otel`, `session-telemetry-otel`, `desktop-product-telemetry`, `product-analytics` |
| Model-written titles | `session-title-llm`; Session titles use the first words of the first message |
| Settings pages, Session panel sections, and Computer Use for the Harness agent's own tools; an ACP agent runs its own tools | `ui-settings-shell`, `ui-settings-agent-loop`, `ui-settings-subagent`, `ui-subagent`, `ui-agent-team`, `ui-cua`, `cua-runtime` |
| Personalized recommendations, which the Harness agent offers through its skills | `action-cards`, `client-ui-action-cards`, `creation-recommendations`, `client-ui-creation-recommendations`, `plugin-recommendations`, `client-ui-plugin-recommendations` |
| Official branding | `ui-brand-official`; the [Seeker ADE brand](../packages/ui-brand-seeker/README.md) fills the sidebar and the blank home page |

The experimental **Voice input** and **Read aloud** plugins need a DeepSeek account, so they do not work with this overlay. To bring a row back, delete its `disabled: true` entry from the overlay and restart the Web UI.

<a id="add-the-deepseek-agent"></a>
## Add the DeepSeek agent

Turn on **DeepSeek Harness** in **Settings → Agents & providers** and save. This applies the [DeepSeek overlay](../overlays/ade-deepseek.overlay.yml) alongside your external agents. To enable it for a single launch, use `npx seeker-ade --deepseek` or `pnpm seeker --deepseek` from a checkout. The switch stays on while that flag is active.

- **Add the key.** Open **Settings**, then **Models**, and enter the key for **DeepSeek API**; the key is stored in the home's `.credentials.yaml`, never in an overlay. A `DEEPSEEK_API_KEY` variable in the environment that starts the Web UI works too. DeepSeek models are listed in the model picker only once a key is available.
- **Use Agent teamwork.** Its switch is in DeepSeek Harness's own model menu, which the Seeker ADE picker covers. To reach it, set `disabled: true` on the row `ui-model-picker-seeker` in an overlay applied last, and restart the Web UI.
- **Start a new Session.** Pick a direct DeepSeek model before sending the first message. Seeker loads Harness tools automatically. To switch between external agents and native Harness tools after the first message, start another Session.
- **Get the tool settings back.** The overlay also brings back the **Shell**, **Agent loop**, and **Subagent** settings pages, the Subagents and Shared tasks sections of the Session panel, and **Computer use**, which the DeepSeek agent's tools use, and the **Personalized recommendations** switch under **General**.

A DeepSeek Session sends its conversation, including the files and command output its tools read, to the DeepSeek API. Each request also carries the [request headers](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/deepseek-llm-api-wire-extensions.md#request-headers) the DeepSeek adapter always adds: the app version, an anonymous identifier stored in the home, and the Session id. The rows that upload Session logs and plugin lists, telemetry, feedback, the DeepSeek account, and DeepSeek web search stay off. The overlay also records the Models page's first-run preview notice, which describes DeepSeek Harness releases, as read.

<a id="further-exploration"></a>
## Further Exploration

- [`dsh-llm-acp` reference](../packages/llm-acp/README.md): agent configuration, permission policies, cancellation, and limitations.
- [Configure models](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md): direct model providers, for a profile without this overlay.
