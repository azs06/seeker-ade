# AGENTS.md

Seeker ADE is a Web UI for ACP coding agents. This repository holds only what Seeker ADE adds: DeepSeek Harness (`dsh`) comes from npm, and Seeker ADE's code runs in it as plugins.

## Layout

```
packages/   Seeker ADE's plugins: llm-acp, ui-brand-seeker, ui-model-picker-seeker, network-access
overlays/   dsh configuration that adds the plugins and turns off what external agents do not use
patches/    Source changes to three dsh packages, applied to the npm packages at install time
launcher/   The `seeker-ade` command and the README npm shows
scripts/    Build, pack, run from source, and move to another dsh release
tests/      Launcher, overlay, and patch tests; plugin tests live in their package
docs/       User guide
```

`.build/` (patched dsh packages), `lib/`, and `dist-seeker/` are generated. Do not edit them.

## Commands

```sh
pnpm install               # also applies patches/ to .build/
pnpm run build             # build every plugin and assemble dist-seeker/package
pnpm seeker                # run the assembled package; data stays in ~/.seeker
pnpm run check             # build, type checks, lint, and tests; CI runs the same
pnpm vitest run <path>     # one test file
pnpm run pack              # write the npm tarball to dist-seeker/
pnpm dsh:version <version> # move to another dsh release
```

## Rules

- Prefer a plugin or an overlay row to a patch. A patch is for behavior dsh offers no extension point for, and each one costs work at every dsh release.
- To change a patch, edit the source in `.build/<package>/`, then regenerate the file as the [README](README.md#change-a-patch) describes. `pnpm install` and `pnpm run build` overwrite `.build/`.
- The dsh version is written only in the `catalog` of `pnpm-workspace.yaml`. Packages name dsh dependencies as `catalog:`.
- Use package names between packages and `.ts` in relative imports. Host code and Client code (`src/client/`) are separate TypeScript programs.
- User-visible text in a plugin comes from its `locale/*.json` files; change every language together.
- `docs/guide.md` lists every row the ADE overlay disables, and a test compares the two.
- Write in English. Comments state what the code cannot show.
- Never commit credentials.
