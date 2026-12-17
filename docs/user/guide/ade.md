---
description: "Use the Web UI as the front end for Claude Code, Codex, pi, and opencode over the Agent Client Protocol, with plugins they do not use turned off."
---

# Use the Web UI with external coding agents

## Summary

The [ADE overlay](../../../apps/cli/config/examples/ade.overlay.yml) turns the `web` profile into a front end for coding agents that speak the Agent Client Protocol (ACP). Claude Code, Codex, pi, and opencode appear in the model picker. New Sessions start with Claude Code and the lean **ADE** mode. The Seeker ADE name and dolphin mark replace the official brand, and plugins for direct model providers, DeepSeek accounts, uploads, and telemetry are turned off. Each agent runs its own model, tools, and context in the Session's working directory; the Web UI shows its replies, asks you to approve its permission requests, and keeps the conversation.

## Table of Contents

- [Prepare the agents](#prepare-the-agents)
- [Start the Web UI](#start-the-web-ui)
- [Work with agents](#work-with-agents)
- [What the overlay turns off](#what-the-overlay-turns-off)
- [Further Exploration](#further-exploration)

-----

<a id="prepare-the-agents"></a>
## Prepare the agents

Install and sign in to each agent you want to use, through its own CLI. opencode serves ACP itself, so its `opencode` command must be on `PATH`. Claude Code, Codex, and pi run through ACP adapters that the overlay starts with `npx`, so they also need Node.js and npm; each adapter uses the same sign-in as the agent's own CLI. An agent you do not install fails only when you select it. The overlay configures these four agents because they were tested with it; any other agent that speaks ACP can be added as another `agents` entry. Listing an agent does not imply endorsement by or affiliation with its maker.

Each agent also reads its own settings. For example, a Claude Code permission mode of `auto` lets it edit files without asking the Web UI.

<a id="start-the-web-ui"></a>
## Start the Web UI

From a source checkout, run:

```sh
pnpm dsh web --patch apps/cli/config/examples/ade.overlay.yml
```

With an installed `dsh`, the experimental package must first be available from your package registry. Then save the overlay as `ade.overlay.yml`, add the package to the Web profile, and pass the overlay's absolute path:

```sh
dsh plugin --profile web add @deepseek-ai/dsh-llm-acp
dsh plugin --profile web add @deepseek-ai/dsh-ui-brand-seeker
dsh web --patch /absolute/path/to/ade.overlay.yml
```

The browser tab title is fixed when the client is built. From a source checkout, build with `DSH_CLIENT_TITLE='Seeker ADE' pnpm run build:artifacts` to show **Seeker ADE** in the tab; a build without the variable shows **DSH Local Build**.

To keep these settings without `--patch`, copy the overlay's rows into `$DSH_HOME/profiles/web/cordis.patch.yml`; use `~/.dsh` when `DSH_HOME` is unset.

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
| Official branding | `ui-brand-official`; the [Seeker ADE brand](../../../packages/experimental/ui-brand-seeker/README.md) fills the sidebar and the blank home page |

The experimental **Voice input** and **Read aloud** plugins need a DeepSeek account, so they do not work with this overlay. To bring a row back, delete its `disabled: true` entry from the overlay and restart the Web UI.

<a id="further-exploration"></a>
## Further Exploration

- [`dsh-llm-acp` reference](../../../packages/experimental/llm-acp/README.md): agent configuration, permission policies, cancellation, and limitations.
- [Configure models](./providers.md): direct model providers, for a profile without this overlay.
