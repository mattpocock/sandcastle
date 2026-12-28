Use `npm run typecheck` for type checking. Before you finish a change, run `npm test`, then the `verify` skill on the agent × sandbox combination it touches.

`tsc` is TypeScript 7 (the `@typescript/native` alias of `typescript@7`). The `typescript` package name is an alias of `@typescript/typescript6`, because TypeScript 7 has no JS API and tsup's declaration build still `require`s one. Don't import `typescript` in our own code, and drop the alias once tsup no longer needs it.

Releasing: before merging the changesets **Version Packages** PR, run `npm run test:local` (real Docker and Podman; CI never runs it). See [docs/agents/releasing.md](./docs/agents/releasing.md).

Check [./GLOSSARY.md](./GLOSSARY.md) for terminology questions.

For user-facing changes, add a changeset to `.changeset`. Check all changesets there first to see if there are duplicates. We use `@changesets/cli`, but you can create/edit the file manually. Make all bugfixes `patch`, all new features or breaking changes `minor` (since we're pre-1.0). Use `package.json#name` for the name.

When changing public-facing behavior, check the user docs in `docs/reference/` and `README.md` to see if they need updating.

## User docs

The user docs are `README.md` and the markdown pages in `docs/reference/`: one page per sandbox provider, the bundled tasks, and the typed agent configuration. `README.md` links to each of them.

- The first line of a page is its `# Title`, and its sections are `##` and below.
- Never reference ADRs from the user docs (`docs/reference/`, `README.md`): no `docs/adr/` links, no "ADR 0018". Keep any reasoning a reader needs in plain words.
- Link between pages with relative paths (`./docker.md#the-image`), and to other repo files relative to the page (`../../src/sandboxes/docker.ts`).
- To add a page, write `docs/reference/<slug>.md` and link it from the Documentation list in `README.md`.

## Agent skills

### Issue tracker

Issues live as GitHub issues in `mattpocock/sandcastle`; external PRs are also a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels. Agent provider support is detailed here. See `docs/agents/triage.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
