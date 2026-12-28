Use `npm run typecheck` for type checking. Before you finish a change, run `npm test`, then the `verify` skill on the agent × sandbox combination it touches.

`tsc` is TypeScript 7 (the `@typescript/native` alias of `typescript@7`). The `typescript` package name is an alias of `@typescript/typescript6`, because TypeScript 7 has no JS API and tsup's declaration build still `require`s one. Don't import `typescript` in our own code, and drop the alias once tsup no longer needs it.

Releasing: before merging the changesets **Version Packages** PR, run `npm run test:local` (real Docker and Podman; CI never runs it) and the `inngest` template's live check. See [docs/agents/releasing.md](./docs/agents/releasing.md).

Check [./GLOSSARY.md](./GLOSSARY.md) for terminology questions.

For user-facing changes, add a changeset to `.changeset`. Check all changesets there first to see if there are duplicates. We use `@changesets/cli`, but you can create/edit the file manually. Make all bugfixes `patch`, all new features or breaking changes `minor` (since we're pre-1.0). Use `package.json#name` for the name.

When changing public-facing behavior, check the user docs in `docs/guide/` and `README.md` to see if they need updating.

## User docs

The user docs are the markdown pages in `docs/guide/`. [aihero.dev/sandcastle](https://www.aihero.dev/sandcastle) renders them as a docs site, and `README.md` links to them.

### Pages, toc and README

- A page is `docs/guide/<slug>.md`, and its file name is its URL: `docs/guide/sandboxes-docker.md` is `aihero.dev/sandcastle/sandboxes-docker`. The first line is its `# Title`; its sections are `##` and below.
- `docs/guide/toc.json` orders the menu. `start` is the Quick start, and `groups` lists every other page on the menu as `{ "title": "...", "pages": ["slug", ...] }`, in menu order: `Guides`, then `Reference` (one page per sandbox provider, `sandboxes-<name>`). `offMenu` lists the pages that render but stay off the menu and out of the README.
- To add a page, write the file, add its slug to `toc.json`, and link it from the Documentation list in `README.md`. Renaming or removing a page touches the same three places, plus `urls.json`.
- Link between pages with relative paths (`./sandboxes-docker.md#the-image`), and to other repo files relative to the page (`../../src/sandboxes/docker.ts`).
- Never reference ADRs from the user docs (`docs/guide/`, `README.md`): no `docs/adr/` links, no "ADR 0018". Keep any reasoning a reader needs in plain words.
- `tests/docs-guide.test.ts` fails when a page is missing from `toc.json`, a menu page is missing from `README.md`, an off-menu page is in it, a listed page has no file, a page lacks its one `# Title`, or the user docs reference an ADR.
- `scripts/docs-links.test.ts` fails on a relative link to a missing file or heading, or an `aihero.dev/sandcastle/…` link (in the docs or a comment in `src/`) to a URL `urls.json` doesn't list, redirect or alias. Today's broken links are allowlisted in `scripts/docs-links-allowlist.json` (rewrite it with `npm run docs:links -- --write`); the list only shrinks.

Anchors follow aihero.dev's heading-slug rule, not GitHub's: `` ## `wt.run()` `` is `#wtrun`.

### Redirects and aliases

`docs/guide/urls.json` lists every URL the docs publish: each page (`sandboxes-docker`) and each heading anchor (`sandboxes-docker#the-image`). After adding, renaming or removing a page or heading, run `npm run docs:urls` and commit the result; `scripts/docs-urls.test.ts` fails when the list is stale. A URL that leaves the list needs a home first, or the command refuses:

- A page that left gets a redirect, `"old-page": "new-page"`, under `redirects`. Redirect to a page, never an anchor: the reader keeps the anchor they came with.
- An anchor that left, including each anchor of a page that left, gets an alias, `"old-page#old-anchor": "new-page#new-anchor"`, under `aliases`.
- A page or anchor with no new home points at its nearest parent page (`"sandboxes-docker#old-option": "sandboxes-docker"`), or at `quick-start`.
- Redirects and aliases stay for good, and must point at a URL in the list. A later change may retarget one to a better home. aihero.dev reads them from this file.

## Agent skills

### Issue tracker

Issues live as GitHub issues in `mattpocock/sandcastle`; external PRs are also a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels. Agent provider support is detailed here. See `docs/agents/triage.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
