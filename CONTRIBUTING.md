# Contributing

This file is for maintainers and triagers. Issues live in [mattpocock/sandcastle](https://github.com/mattpocock/sandcastle/issues): [`docs/agents/issue-tracker.md`](./docs/agents/issue-tracker.md) covers the tracker, and [`docs/agents/triage.md`](./docs/agents/triage.md) the labels.

## Should a provider be built in?

Someone asks for a new agent provider or sandbox provider. Decide with three gates. The provider is built in only if it passes all three.

1. **Reach.** The provider's npm or PyPI package had at least 200,000 downloads in the last 7 days. For an agent provider, measure the agent's CLI. For a sandbox provider, measure the platform's SDK.
2. **Verifiable.** Maintainers can run it live in the verify harness ([`.agents/skills/verify/SKILL.md`](./.agents/skills/verify/SKILL.md)), with an account they control.
3. **Headless.** An agent provider's CLI has a non-interactive mode with machine-readable output. A sandbox provider's platform has an exec API with stdin and stdout, and file copy in and out.

If any gate fails, the answer is: publish it as a community package on the public provider API ([`AgentProvider`](./docs/guide/agent-provider-api.md#agentprovider), or [`SandboxProvider`](./docs/guide/sandbox-provider-api.md#sandboxprovider) and its helpers). Once it's published, add it to [Community providers](./docs/guide/community-providers.md).

External PRs that add a provider are never merged, whatever the gates say. Maintainers build every built-in provider themselves. For an agent provider, [`docs/agents/adding-an-agent-provider.md`](./docs/agents/adding-an-agent-provider.md) is the full capability bar and the build checklist.

### Measuring Reach

For an npm package, read `downloads` from the npm downloads API. Scoped names go in the URL as they are:

```bash
curl -s https://api.npmjs.org/downloads/point/last-week/<package> | jq .downloads
```

For a PyPI package, read `data.last_week` from pypistats:

```bash
curl -s https://pypistats.org/api/packages/<package>/recent | jq .data.last_week
```

If a provider has packages on both registries, it passes when either one reaches 200,000. Post the command and the number on the issue, so the decision can be checked.
