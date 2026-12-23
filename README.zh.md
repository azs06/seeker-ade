# Seeker ADE

[English](README.md) | 中文

Seeker ADE is an agent development environment: a Web UI that drives coding agents such as Claude Code, Codex, Gemini CLI, pi, and opencode over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). Each agent runs its own model, tools, and context in the Session's working directory; the Web UI shows its replies, commands, and diffs, asks you to approve its permission requests, and keeps the conversation.

Seeker ADE is a fork of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), an open-source agent harness developed by DeepSeek AI and built on an **everything-is-a-plugin** architecture powered by [Cordis](https://github.com/cordiverse/cordis). Seeker ADE is not affiliated with or endorsed by DeepSeek. It adds:

- [`dsh-llm-acp`](packages/experimental/llm-acp/README.md), which offers each ACP agent's models, shows its commands and diffs as cards, resumes its sessions, and lets one agent ask the others for help, such as a review.
- The [ADE overlay](apps/cli/config/examples/ade.overlay.yml), which makes Claude Code and the lean **ADE** mode the defaults, turns on worktree Sessions and the change request panel, and turns off plugins for direct model providers, DeepSeek accounts, uploads, and telemetry.
- The [Seeker ADE brand](packages/experimental/ui-brand-seeker/README.md): the name and dolphin mark in the sidebar, the home page, and the app icons.
- The [model picker](packages/experimental/ui-model-picker-seeker/README.md), which shows agents, models, and reasoning efforts side by side and keeps favorite models.
- [Network access](packages/experimental/network-access/README.md) from your other devices, with switches in **Settings** for the local network and Tailscale.

Guide: [Use the Web UI with external coding agents](docs/user/guide/ade.md). Upstream documentation: [https://deepseek-harness.github.io/deepseek-harness/](https://deepseek-harness.github.io/deepseek-harness/)

## Developer preview

Seeker ADE follows DeepSeek Harness, which is in _developer preview_ and iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

Review the [safety notice](SAFETY.zh.md) before running the project. Agents act with their own permissions: an agent whose own settings allow edits or commands without asking does not ask the Web UI first.

## Run

### Prepare the agents

Install and sign in to each agent you want to use, through its own CLI. opencode serves ACP itself, so its `opencode` command must be on `PATH`. The overlay starts Gemini CLI and the ACP adapters of Claude Code, Codex, and pi with `npx`.

### Run with npx

Install Node.js 24.22.3 or later, then run:

```sh
npx seeker-ade
```

The [`seeker-ade`](https://www.npmjs.com/package/seeker-ade) package starts the released DeepSeek Harness 0.3.0-rc.3 with this fork's ACP adapter, brand, and overlays, at `http://127.0.0.1:3080`, and opens it in the default browser. Arguments go to `dsh web`, so `npx seeker-ade --no-open --port 3091` runs the server on another port without opening a browser, and `npx seeker-ade --deepseek` adds the DeepSeek overlay described below. Data stays in `~/.seeker`, as when running from source. An installed Web app keeps DeepSeek Harness's name and icons.

### Use it from another device

To use Seeker ADE from your phone or another computer, open **Settings** > **Remote connection**, turn on **Tailscale** or **Local network**, and sign the device in on the same page. To turn one on for a single run, start `npx seeker-ade` or `pnpm seeker` with `--tailscale` or `--lan`. The [guide](docs/user/guide/ade.md#use-it-from-another-device) covers setup and safety.

### Run from source

Seeker ADE also runs from a repository checkout. Install `Node.js` and `pnpm` in the versions that [`package.json`](package.json) names, then run:

```sh
git clone https://github.com/azs06/seeker-ade.git
cd seeker-ade
pnpm install
pnpm seeker build
pnpm seeker
```

`pnpm seeker build` prepares the repository artifacts with **Seeker ADE** as the browser tab title. `pnpm seeker` starts the Web UI with the ADE overlay at `http://127.0.0.1:3080` by default and opens it in the default browser; arguments after it go to `dsh web`, so `pnpm seeker --no-open` runs the server without opening a browser. Seeker ADE keeps its Sessions, sign-ins, and profiles in `~/.seeker`, so it runs beside a DeepSeek Harness installation, which uses `~/.dsh`, without sharing either; set `DSH_HOME` to use another folder.

To also use DeepSeek models through DeepSeek Harness's own agent, add the opt-in DeepSeek overlay with `pnpm seeker --patch apps/cli/config/examples/ade-deepseek.overlay.yml` and enter a DeepSeek API key under **Settings** > **Models**; the [guide](docs/user/guide/ade.md#add-the-deepseek-agent) lists what it turns back on and what DeepSeek requests carry.

## Community and support

- Report Seeker ADE problems in [this repository's issues](https://github.com/azs06/seeker-ade/issues).
- Report problems that also occur in DeepSeek Harness without the ADE overlay to [DeepSeek Harness Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions).

## Contributing

Open an issue or pull request in this repository. Changes that belong to DeepSeek Harness itself follow its [contributing guide](CONTRIBUTING.zh.md) upstream.

## Development

Start with the [development guide](docs/development.zh.md) and [architecture documentation](docs/architecture.zh.md).

`pnpm run dev:web` builds, serves, and rebuilds client bundles on source edits in one terminal, and `make help` lists the matching Make targets for Web and Desktop; the guide's application commands section owns the full table. To bring in upstream changes, add `https://github.com/deepseek-ai/deepseek-harness.git` as the `upstream` remote and merge its `master` branch.

`pnpm seeker build` followed by `pnpm run seeker:pack` writes the `seeker-ade` npm package to `dist-seeker/`. The package depends on the released `@deepseek-ai/dsh` at this checkout's version and carries this fork's ACP adapter, brand, model picker, Workspace controller, chat page, and slash command list; [`scripts/pack-seeker.ts`](scripts/pack-seeker.ts) describes what it rewrites. To try it before publishing, run `npx --yes --package dist-seeker/seeker-ade-0.2.0.tgz seeker-ade`.

For agents, follow [AGENTS.md](AGENTS.md).

## Citation

Seeker ADE builds on DeepSeek Harness; cite the upstream project:

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
