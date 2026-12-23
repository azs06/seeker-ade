---
description: "Seeker ADE name, placeholder dolphin mark, and home greeting for the sidebar and blank home page."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-brand-seeker

## Summary

This package shows the Seeker ADE name and a placeholder dolphin mark in the Web sidebar and above the blank home page, and greets there. The [ADE overlay](../../../docs/user/guide/ade.md) adds it and turns off the official brand package. It takes no configuration and adds no model requests.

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

Start the Web UI with the ADE overlay, which inserts this row and disables `ui-brand-official`. The sidebar then shows the dolphin and the name **Seeker ADE**, the collapsed sidebar shows the dolphin, and the blank home shows the dolphin in place of the fish.

The blank home also shows a greeting in place of the default headline and its **Preview** badge. Each time a blank home appears, the device clock picks one line: in half of the cases the line for the time of day, such as "Good evening, what are we building?", otherwise one of three lines for any time, such as "Where do we dive in?". The line stays until the home closes. It contains no account details, follows the interface language, and does not appear in embedded chats.

The mark is drawn in the current text color, so it follows the light and dark themes.

The browser tab title is set at build time. From a source checkout, `pnpm seeker build` builds the client with the name in the tab; a build without that variable shows `DSH Local Build`. On a published DeepSeek Harness build, which writes `DeepSeek Harness` into the title, the plugin replaces that name with Seeker ADE while it is active and swaps the favicon for the dolphin, restoring the original favicon when it stops.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The sidebar mark and name install as one declaration-aware registration set through nested `ctx.slots.inject()` calls, so both appear and withdraw together whether this row activates before or after the sidebar. The blank-home mark waits on its own declaration in the same way. The greeting is a layer of the `conversation.hero.headline` Slot that omits the default headline. Its stylesheet hides the element after the Slot, which is the preview badge, because the Hero renders the badge without an option. [`src/client/HomeGreeting.tsx`](src/client/HomeGreeting.tsx) picks the line from the second and the hour, so a fixed clock reproduces it. The product name and the greetings have a dictionary per language in namespace `ui-brand-seeker`; the name is the same in each. [`src/client/document-brand.ts`](src/client/document-brand.ts) watches `<head>` with a `MutationObserver` so that title changes made by the Web app keep the replacement, and points each `link[rel=icon]` at an inline SVG: a light-teal dolphin for `prefers-color-scheme: dark` icons, a dark-teal one otherwise. The browser half is [`src/client/index.ts`](src/client/index.ts); the node half is an empty Loader seat.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-brand-official](../../client/ui-brand-official/README.md) — the official brand package this one replaces in the ADE overlay.
- [ui-sidebar](../../client/ui-sidebar/README.md) — declares `sidebar.brand.mark` and `sidebar.brand.name` and renders their fallbacks.
- [ui-conversation](../../client/ui-conversation/README.md) — declares `conversation.hero.brand.mark` and `conversation.hero.headline` on the blank home.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package contributes browser presentation only; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Placeholder artwork** — the dolphin is a simple single-color drawing meant to be replaced by final artwork.
- **The greeting needs the headline Slot** — the released `dsh-client-ui-conversation` 0.3.0-rc.3 does not declare `conversation.hero.headline`, so with it the home shows the DeepSeek Harness headline and **Preview** badge. The `seeker-ade` package that `pnpm run seeker:pack` writes carries this checkout's copy instead.
- **The browser title and icons are separate** — the title comes from `DSH_CLIENT_TITLE` at build time, or from this plugin's replacement on a published build; the favicon in a running tab comes from this plugin, while the install icons and the installed Web app's name are files in `apps/web/public`, and the app icons are rendered from `apps/desktop/resources/icon.svg`.
- **Installer banners are separate files** — the Windows installer pages use the bitmaps in `apps/desktop/installer/assets`, which carry the same placeholder dolphin and must be redrawn with the final artwork.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
