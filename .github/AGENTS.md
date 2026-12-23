# AGENTS.md — GitHub Actions

[ci.yml](workflows/ci.yml) is the only workflow. It runs type checking, lint, duplication, documentation gates, and the complete build on GitHub-hosted Linux for pull requests and pushes to main. It needs no secrets, repository variables, or self-hosted runners; keep its token read-only.

Tests, snapshots, Windows and macOS checks, benchmarks, real-API tests, packaging, and publication have no workflow in this repository. Run the relevant commands locally. Upstream keeps workflows for them in [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness/tree/master/.github/workflows).
