---
description: "Use the Web UI as the front end for Claude Code, Codex, pi, and opencode over the Agent Client Protocol, with plugins they do not use turned off."
---

# Use the Web UI with external coding agents

## Summary

The [ADE overlay](../../../apps/cli/config/examples/ade.overlay.yml) turns the `web` profile into a front end for coding agents that speak the Agent Client Protocol (ACP). Claude Code, Codex, pi, and opencode appear in the model picker. New Sessions start with Claude Code and the lean **ADE** mode. The Seeker ADE name and dolphin mark replace the official brand, and plugins for direct model providers, DeepSeek accounts, uploads, telemetry, and the Harness agent's own tools are turned off; an opt-in second overlay brings back DeepSeek Harness's own agent with a DeepSeek API key. Each agent runs its own model, tools, and context in the Session's working directory; the Web UI shows its replies, asks you to approve its permission requests, and keeps the conversation.

## Table of Contents

- [Prepare the agents](#prepare-the-agents)
- [Start the Web UI](#start-the-web-ui)
- [Work with agents](#work-with-agents)
- [What the overlay turns off](#what-the-overlay-turns-off)
- [Add the DeepSeek agent](#add-the-deepseek-agent)
- [Further Exploration](#further-exploration)

-----

<a id="prepare-the-agents"></a>
## Prepare the agents

Install and sign in to each agent you want to use, through its own CLI. opencode serves ACP itself, so its `opencode` command must be on `PATH`. Claude Code, Codex, and pi run through ACP adapters that the overlay starts with `npx`, so they also need Node.js and npm; each adapter uses the same sign-in as the agent's own CLI. An agent you do not install fails only when you select it. The overlay configures these four agents because they were tested with it; any other agent that speaks ACP can be added as another `agents` entry. Listing an agent does not imply endorsement by or affiliation with its maker.

Each agent also reads its own settings. For example, a Claude Code permission mode of `auto` lets it edit files without asking the Web UI.

<a id="start-the-web-ui"></a>
## Start the Web UI

Run the published package with Node.js 24.22.3 or later:

```sh
npx seeker-ade
```

`npx seeker-ade` starts the released DeepSeek Harness 0.3.0-rc.3 with the overlay and this fork's plugins; `npx seeker-ade --deepseek` also applies the [DeepSeek overlay](#add-the-deepseek-agent). From a source checkout, build once, then start the Web UI:

```sh
pnpm seeker build
pnpm seeker
```

Both commands run `dsh web` with the overlay and keep Sessions, sign-ins, and profiles in `~/.seeker`, apart from a DeepSeek Harness installation in `~/.dsh`. The overlay also creates the first Workspace in `Documents/seeker-ade/default-workspace` instead of `Documents/deepseek-harness`. Set `DSH_HOME` to use another folder. Arguments after either command go to `dsh web`, for example `pnpm seeker --port 3091 --no-open`. `pnpm seeker build` builds the client with **Seeker ADE** as the browser tab title.

With an installed `dsh`, the experimental package must first be available from your package registry. Then save the overlay as `ade.overlay.yml`, add the package to the Web profile, and pass the overlay's absolute path:

```sh
dsh plugin --profile web add @deepseek-ai/dsh-llm-acp
dsh plugin --profile web add @deepseek-ai/dsh-ui-brand-seeker
dsh web --patch /absolute/path/to/ade.overlay.yml
```

These commands use `$DSH_HOME`, or `~/.dsh` when it is unset; set `DSH_HOME` on each of them to keep Seeker ADE apart from DeepSeek Harness. The browser tab title is fixed when the client is built, so a build without `DSH_CLIENT_TITLE='Seeker ADE'` shows **DSH Local Build**.

<a id="work-with-agents"></a>
## Work with agents

- **Choose an agent.** Pick Claude Code, Codex, pi, or opencode in the model picker. Each lists one model, `agent`; the agent uses the model configured in its own settings.
- **Approve requests.** When an agent asks before running a command or writing a file, the Web UI shows **Reject** and **Allow once**. The agent decides how to continue after a rejection; when it ends the turn as cancelled, the turn completes normally with its text so far.
- **Choose the access mode.** The access mode controls only how the agent's permission requests are answered: **Workspace Write** shows each request for approval, and **Full access** rejects every request without asking. The agent's own sandbox and permission settings decide what it may do without asking.
- **Switch agents.** Selecting another agent in the same Session starts it with the earlier conversation as a transcript, so it can continue the work.
- **Restart.** After the Web UI restarts, the next message starts a new agent process that receives the earlier conversation the same way.
- **Read tool activity.** Agent thoughts, commands, file reads, and plans appear as reasoning lines, not as tool cards.

Sessions created before you added the overlay keep their mode and continue to work. Without the overlay, Sessions created in ADE mode keep their history but cannot send messages until the overlay is added again.

<a id="what-the-overlay-turns-off"></a>
## What the overlay turns off

| Group | Rows |
|---|---|
| Direct model providers and the **Models** settings page | `llm-pi-ai`, `llm-deepseek`, `llm-deepseek-account`, `deepseek-llm-api-extensions`, `ui-settings-models` |
| DeepSeek account, chat import, and web search | `deepseek-account`, `deepseek-auth`, `deepseek-chat-import`, `ui-settings-account`, `ui-account-notifications`, `web-search-deepseek`, `web-deepseek-api`, `ui-settings-web-search` |
| Message feedback, uploads, and telemetry | `message-feedback`, `ui-message-feedback`, `session-log-deepseek`, `plugin-package-inventory-deepseek`, `otel`, `session-telemetry-otel`, `desktop-product-telemetry`, `product-analytics` |
| Model-written titles | `session-title-llm`; Session titles use the first words of the first message |
| Settings pages, Session panel sections, and Computer Use for the Harness agent's own tools; an ACP agent runs its own tools | `ui-settings-shell`, `ui-settings-agent-loop`, `ui-settings-subagent`, `ui-subagent`, `ui-agent-team`, `ui-cua`, `cua-runtime` |
| Official branding | `ui-brand-official`; the [Seeker ADE brand](../../../packages/experimental/ui-brand-seeker/README.md) fills the sidebar and the blank home page |

The experimental **Voice input** and **Read aloud** plugins need a DeepSeek account, so they do not work with this overlay. To bring a row back, delete its `disabled: true` entry from the overlay and restart the Web UI.

<a id="share-with-other-devices"></a>
## Share with other devices

By default only the machine running Seeker ADE can open it. Two flags, accepted by both `npx seeker-ade` and `pnpm seeker`, let your other devices in:

```sh
npx seeker-ade --lan        # devices on your local network, over plain HTTP
npx seeker-ade --tailscale  # devices on your tailnet, over HTTPS
```

- **`--lan`** serves on this machine's private IPv4 address. If the machine has several, for example a Docker bridge beside Wi-Fi, the command lists them so you can pass one with `--host`. Traffic is not encrypted, so use it only on a network you trust.
- **`--tailscale`** needs the Tailscale CLI, 1.52 or later, with MagicDNS and HTTPS certificates enabled for the tailnet. It runs `tailscale serve` until Seeker ADE stops and never uses Funnel, so the address is not public.

The Web UI listens on one address, so the flags cannot be combined, and with `--lan` it no longer answers at `127.0.0.1`. Open the URL printed at startup on the other device, or open the address without its token and approve the device in **Settings**, then **Remote connection**. A signed-in device can run agents and commands on this machine, so share the printed URL only with people you trust that far.

<a id="add-the-deepseek-agent"></a>
## Add the DeepSeek agent

The opt-in [DeepSeek overlay](../../../apps/cli/config/examples/ade-deepseek.overlay.yml) brings back DeepSeek Harness's own agent next to the external agents, so a Session can use DeepSeek models with an API key. Apply it after the ADE overlay, with `npx seeker-ade --deepseek` or from a checkout:

```sh
pnpm seeker --patch apps/cli/config/examples/ade-deepseek.overlay.yml
```

- **Add the key.** Open **Settings**, then **Models**, and enter the key for **DeepSeek API**; the key is stored in the home's `.credentials.yaml`, never in an overlay. A `DEEPSEEK_API_KEY` variable in the environment that starts the Web UI works too. DeepSeek models are listed in the model picker only once a key is available.
- **Choose a preset with tools.** Start a DeepSeek Session with a preset that has tools, such as **Standard mode**; the **ADE** preset loads no tools, because external agents bring their own.
- **Get the tool settings back.** The overlay also brings back the **Shell**, **Agent loop**, and **Subagent** settings pages, the Subagents and Shared tasks sections of the Session panel, and **Computer use**, which the DeepSeek agent's tools use.

A DeepSeek Session sends its conversation, including the files and command output its tools read, to the DeepSeek API. Each request also carries the [request headers](../../deepseek-llm-api-wire-extensions.md#request-headers) the DeepSeek adapter always adds: the app version, an anonymous identifier stored in the home, and the Session id. The rows that upload Session logs and plugin lists, telemetry, feedback, the DeepSeek account, and DeepSeek web search stay off. The overlay also records the Models page's first-run preview notice, which describes DeepSeek Harness releases, as read.

<a id="further-exploration"></a>
## Further Exploration

- [`dsh-llm-acp` reference](../../../packages/experimental/llm-acp/README.md): agent configuration, permission policies, cancellation, and limitations.
- [Configure models](./providers.md): direct model providers, for a profile without this overlay.
