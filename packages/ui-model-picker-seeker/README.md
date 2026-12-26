---
description: "Seeker ADE composer model picker with agents, models, favorites, and reasoning efforts side by side."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-model-picker-seeker

## Summary

This package replaces the composer's model menu with one that shows agents, models, and reasoning efforts side by side. It adds favorite models and number-key selection. The [ADE overlay](../../docs/guide.md) adds it. It takes no configuration, and the shared [model selection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-model-selection/README.md) plugin keeps the catalog and the saved choice.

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

Start the Web UI with the ADE overlay. The composer button shows the agent's logo, the model in use, and its reasoning effort. It opens the picker:

- **Agents** are on the left, below a star that opens the favorites. Claude Code, Codex, Antigravity, pi, opencode, and DeepSeek are shown by their logos, and any other agent by two letters of its name. The name is in the tooltip and above the agent's models.
- **Models** of the selected agent are in the middle. An agent with more than seven models lists its first six and **Show more**; the complete list appears at once when the model in use would be left out. Typing in the search field searches the models of every agent.
- **Reasoning** lists the efforts of the model in use and marks its default.
- **Ultracode** is a switch below the efforts, shown for a Claude Code model that offers it. Until a model has been used, the switch follows the [agent's other models](../llm-acp/README.md#known-limitations-and-deferred-work). Off means off, whatever Claude Code's own settings say. It makes the agent work in multi-agent workflows by default, which uses more tokens. It applies from the next message, is saved with the Session, and stays on when another effort is chosen; choosing another model turns it off.

Choosing a model applies it with its default effort and leaves the picker open to choose another effort, unless the model has none. Choosing an effort, or the entry already in use, closes the picker.

| Key | Action |
|---|---|
| Up, Down | Move through the models, or through the agents or efforts while one of them has focus |
| Enter | Choose the highlighted model |
| Ctrl+1 to Ctrl+9, Cmd+1 to Cmd+9 on macOS | Choose a listed model and close the picker |
| Escape | Close the picker |

The star on a row adds the model to the favorites or removes it. Favorites are kept in the browser's local storage under `dsh.model-picker-seeker.favorites.v1` and apply to every Session opened in that browser; clearing the site's data deletes them. In a window up to 640px wide, the agents move above the models and the efforts below them.

To use the shared model menu instead, set `disabled: true` on the row `ui-model-picker-seeker`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers `conversation.input.model` at priority `-1`. The slot renders its lowest-priority entry, so the picker covers the shared menu, which is registered at `0` and returns when this plugin stops. Loading, selection, and errors go through `ctx.modelDirectories`, the same directory that `/model` uses. Copy that both controls need comes from the shared `model` dictionary; the rest is in this package's `ui-model-picker-seeker` dictionary.

[`src/client/rows.ts`](src/client/rows.ts) decides which models and efforts are listed. A model offers Ultracode through effort ids that end in `+ultracode`, defined by [llm-acp](../llm-acp/src/ultracode.ts); the picker shows them as one switch and selects the matching id. [`src/client/favorites.ts`](src/client/favorites.ts) stores the favorites, [`src/client/agent-logos.tsx`](src/client/agent-logos.tsx) draws the logos, and [`src/client/ModelPicker.tsx`](src/client/ModelPicker.tsx) renders the button and the picker. The node half is an empty Loader seat.

The agent logos are trademarks of their owners. They identify each owner's agent and imply no affiliation or endorsement. Except for the DeepSeek logo, their outlines come from [Lobe Icons](https://github.com/lobehub/lobe-icons), MIT License.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-model-selection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-model-selection/README.md) — the shared menu, the `/model` command, and `ctx.modelDirectories`.
- [llm-acp](../llm-acp/README.md) — supplies each ACP agent's models and efforts.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package contributes a browser control only; the shared model selection service records the choice.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Plugin entries of the shared menu are not shown** — the picker does not render `conversation.input.model.options`, `.pane`, or `.label`. The **Agent teamwork** switch of DeepSeek Harness's own agent is such an entry, so it needs the shared menu.
- **Logos follow the provider id** — an agent configured under another id than the ADE overlay uses is shown by letters, and two agents can share the same letters.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
