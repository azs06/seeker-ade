# Seeker ADE

Seeker ADE is a Web UI for coding agents that speak the Agent Client Protocol (ACP): Claude Code, Codex, Gemini CLI, pi, and opencode. It runs on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and is not affiliated with or endorsed by DeepSeek. Source and documentation: [github.com/azs06/seeker-ade](https://github.com/azs06/seeker-ade).

## Run

Install Node.js, install and sign in to each agent you want to use through its own CLI, then run:

```sh
npx seeker-ade
```

The Web UI starts at `http://127.0.0.1:3080` and opens in the default browser. Arguments go to `dsh web`; for example, `npx seeker-ade --no-open --port 3091` runs the server on another port without opening a browser.

Seeker ADE keeps its Sessions, sign-ins, and profiles in `~/.seeker` and creates its first Workspace in `Documents/seeker-ade/default-workspace`, so it runs beside a DeepSeek Harness installation without sharing either. Set `DSH_HOME` to use another home folder.

To use Seeker ADE from your phone or another computer, open **Settings** > **Remote connection**, turn on **Tailscale** or **Local network**, and sign the device in on the same page. To turn one on for a single run, start with `--tailscale` or `--lan`. Tailscale is encrypted; the local network uses plain HTTP, so use it only on a network you trust. A signed-in device can run commands as you. The [guide](https://github.com/azs06/seeker-ade/blob/main/docs/guide.md#use-it-from-another-device) has the details.

Open **Settings → Agents & providers** to choose a default, add an ACP command, or disable or remove providers. External agents use ADE automatically. For direct DeepSeek access, enable **DeepSeek Harness**, save, then enter your API key in **Settings → Models**. Choose a DeepSeek model in a new Session. The [guide](https://github.com/azs06/seeker-ade/blob/main/docs/guide.md) covers setup and the optional `--deepseek` flag.

## What you can do

- Pick the agent, its model, and its reasoning effort side by side in the model picker, switch on Ultracode for Claude Code, star the models you use often, and choose a mode such as planning with `/mode`.
- Let one agent ask others for a review: "Fix this, then get a review from @gpt and @fable". Type `@` to see the agents and the models each one reports.
- Follow commands, diffs, and plans as cards, and approve the agent's permission requests.
- Start a Session in its own Git worktree and review local changes and pull requests. GitHub status needs a signed-in `gh`; on Linux, Git information needs the `bubblewrap` package.
- Continue a Session after a restart in the agent's own session, when the agent supports it.

At launch, Seeker ADE starts each agent once in the background to list its models; it sends no prompt.

## What is inside

This package starts the released `@deepseek-ai/dsh` with the Seeker ADE overlays. It carries eight plugins the release does not include in this form: the ACP agent adapter, the Seeker ADE brand, the model picker, agent settings, network access, a Workspace controller that names the Documents folder, a chat page that shows the Seeker ADE greeting, and a slash command list that handles many agent commands at once. The last three replace released plugins, so an overlay that changes one of them names the row `seeker-workspace-controller`, `seeker-ui-conversation`, or `seeker-ui-commands`. The browser tab title and favicon come from the brand plugin at run time; the install icons and the name of an installed Web app are still DeepSeek Harness's.

## License

MIT, as DeepSeek Harness; see `LICENSE`.
