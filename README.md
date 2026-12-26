# Seeker ADE

Seeker ADE is an agent development environment: a Web UI that drives coding agents such as Claude Code, Codex, Gemini CLI, pi, and opencode over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). Each agent runs its own model, tools, and context in the Session's working directory; the Web UI shows its replies, commands, and diffs, asks you to approve its permission requests, and keeps the conversation.

Seeker ADE runs on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`), an open-source agent harness by DeepSeek AI in which everything is a plugin. It uses the released npm packages; this repository holds only what Seeker ADE adds. Seeker ADE is not affiliated with or endorsed by DeepSeek.

## Run

Install Node.js 24.22.3 or later, install and sign in to each agent you want to use through its own CLI, then run:

```sh
npx seeker-ade
```

The Web UI starts at `http://127.0.0.1:3080` and opens in the default browser. The [guide](docs/guide.md) covers agents, use from other devices, worktrees, and the optional DeepSeek agent. Read the [safety notice](SAFETY.md) first: agents act with their own permissions.

## What is here

| Path | Contents |
|---|---|
| [`packages/llm-acp`](packages/llm-acp/README.md) | Offers each ACP agent's models, shows its commands and diffs as cards, resumes its sessions, and lets one agent ask others for help |
| [`packages/ui-model-picker-seeker`](packages/ui-model-picker-seeker/README.md) | Agents, models, and reasoning efforts side by side, with favorites |
| [`packages/ui-brand-seeker`](packages/ui-brand-seeker/README.md) | Name, dolphin mark, and home page greeting |
| [`packages/agent-settings`](packages/agent-settings) | Manages ACP commands, the default provider and direct DeepSeek access in **Settings** |
| [`packages/network-access`](packages/network-access/README.md) | Switches in **Settings** that open the Web UI to the local network or Tailscale |
| [`overlays/`](overlays/ade.overlay.yml) | The `dsh` configuration that adds these plugins and turns off what external agents do not use |
| `patches/` | Source changes to three `dsh` packages that have no extension point for them |
| `launcher/` | The `seeker-ade` command |

## Develop

Install the Node.js and pnpm versions that [`package.json`](package.json) names, then run:

```sh
git clone https://github.com/azs06/seeker-ade.git
cd seeker-ade
pnpm install
pnpm run build
pnpm seeker
```

`pnpm seeker` runs the same package that npm users get, with the same options as `npx seeker-ade`. Run `pnpm run build` again after a change, and `pnpm run check` before you push.

### Move to another DeepSeek Harness release

```sh
pnpm dsh:version 0.3.0-rc.4
pnpm install
pnpm run check
```

The first command changes the versions in `pnpm-workspace.yaml`. `pnpm install` then names each patch that no longer applies. Also compare [`scripts/client-bundle.ts`](scripts/client-bundle.ts) with `packages/client/tsdown.client.ts` in the new release, because it defines the format of the browser files, and drop a patch when the release makes it unnecessary.

### Change a patch

`pnpm install` copies each patched package to `.build/<package>/` and applies `patches/<package>.patch`. Edit the files there, then write the patch again from the repository root:

```sh
package=dsh-client-ui-commands
(cd .build && rm -rf a b && mkdir a b && cp -R ../node_modules/@deepseek-ai/$package/{src,locale} a && cp -R $package/{src,locale} b; git diff --no-index --no-prefix --full-index a b > ../patches/$package.patch; rm -rf a b)
```

Do this before the next `pnpm install` or `pnpm run build`, which replace `.build/`.

### Publish

Raise `version` in `package.json`, run `pnpm run pack`, and publish the tarball it writes to `dist-seeker/`.

## License

[MIT](LICENSE). The patched packages and the browser bundle configuration come from DeepSeek Harness, also under the MIT license.
