Use `npm run typecheck` for type checking. Before you finish a change, run `npm test`, then the `verify` skill on the agent × sandbox combination it touches.

`tsc` is TypeScript 7 (the `@typescript/native` alias of `typescript@7`). The `typescript` package name is an alias of `@typescript/typescript6`, because TypeScript 7 has no JS API and tsup's declaration build still `require`s one. Don't import `typescript` in our own code, and drop the alias once tsup no longer needs it.

Releasing: before merging the changesets **Version Packages** PR, run `npm run test:local` (real Docker and Podman; CI never runs it). See [docs/agents/releasing.md](./docs/agents/releasing.md).

Check [./GLOSSARY.md](./GLOSSARY.md) for terminology questions.

For user-facing changes, add a changeset to `.changeset`. Check all changesets there first to see if there are duplicates. We use `@changesets/cli`, but you can create/edit the file manually. Make all bugfixes `patch`, all new features or breaking changes `minor` (since we're pre-1.0). Use `package.json#name` for the name.

When changing public-facing behavior, check the user docs in `docs/guide/` to see if they need updating.

## User docs

The user docs are the markdown pages in `docs/guide/`. [aihero.dev/sandcastle](https://www.aihero.dev/sandcastle) renders them as a docs site, and `README.md` links to them.

- One page per major term in `GLOSSARY.md`, at `docs/guide/<slug>.md`, with its related terms folded in. The file name is the page's URL: `docs/guide/prompts.md` is `aihero.dev/sandcastle/prompts`. The first line is the page's `# Title`, and its sections are `##` and below.
- A term page opens with a short runnable example, then the details, then a `## Related terms` list of links. It does not repeat definitions: those live on one page.
- `docs/guide/glossary.md` (last in the `Reference` group) defines each user-facing term for readers, one `## Term` entry each, in alphabetical order. It is hand-written, not copied: `GLOSSARY.md` stays the agents' source, and each entry's name must be a term `GLOSSARY.md` defines. When a term is added, renamed or changes meaning in `GLOSSARY.md`, update its entry.
- On every other guide page, the first mention of each glossary term links to its entry (`[worktrees](./glossary.md#worktree)`). A mention is the entry's name, whole word, case-insensitive, plural allowed (`-s`, `-es`, `-y` to `-ies`), outside code, headings and other links; a hyphen joins words, so `no-sandbox` is not a mention of `sandbox`, and a longer term wins, so `agent provider` is not a mention of `agent`. If a word is a mention by these rules but means something else (an interactive "prompt"), reword it.
- Explain each term once in the guide, at its home: its first mention on the earliest page in `toc.json` order that mentions it. Weave one or two plain sentences into the prose there (keep the link); every other page only links it. Each glossary entry ends `First explained in [<Page title>](./<page>.md).`
- Never reference ADRs from the user docs (`docs/guide/`, `README.md`): no `docs/adr/` links, no "ADR 0018". Keep any reasoning a reader needs in plain words.
- The `toc.json` groups follow `GLOSSARY.md`'s groups. The start page (`getting-started`) and the `Reference` group (`run`, every `RunOptions` option and result field, `cli`, and `glossary`) are not term pages. Each option is explained on its term page, and listed once in the reference.
- `docs/guide/toc.json` orders and groups the pages for the sidebar. `start` is the page a new reader opens first. `groups` lists every other page as `{ "title": "...", "pages": ["slug", ...] }`, in sidebar order.
- To add a page, write `docs/guide/<slug>.md`, add its slug to a group in `toc.json`, and link it from the Documentation list in `README.md`. Renaming or removing a page touches the same three places.
- `docs/guide/urls.json` lists every URL the docs publish: each page (`prompts`) and each heading anchor (`prompts#built-in-prompt-arguments`, under aihero.dev's heading-slug rule). After adding, renaming or removing a page or heading, run `npm run docs:urls` and commit the result. A URL that leaves the list needs a home first, or the command refuses and `scripts/docs-urls.test.ts` fails:
  - A page that left gets a redirect, `"old-page": "new-page"`, under `redirects`. Redirect to a page, never an anchor: the reader keeps the anchor they came with.
  - An anchor that left, including each anchor of a page that left, gets an alias, `"old-page#old-anchor": "new-page#new-anchor"`, under `aliases`.
  - A page or anchor with no new home points at its nearest parent page (`"run#old-option": "run"`).
  - Redirects and aliases stay for good, and must point at a URL in the list. aihero.dev reads them from this file.
- Link between pages with relative paths (`./prompts.md#built-in-prompt-arguments`), and to other repo files relative to the page (`../../src/sandboxes/docker.ts`).
- Every fenced block in `docs/guide/` and the README has a language. TypeScript blocks (`ts`, `typescript`) are code: `scripts/docs-examples.test.ts` type-checks each one as its own module against `src/` (`@ai-hero/sandcastle` and its `sandboxes/*` entry points resolve there), so write complete examples, imports included. Mark everything else with a non-code language (`bash`, `text`, `markdown`). Never cut lines with `// ...`: that fails the check. Fold them instead, between two whole-line marker comments, which aihero.dev renders collapsed for the reader to expand:

  ```ts
  // #region imports
  import { run } from "@ai-hero/sandcastle";
  // #endregion
  ```

  The label after `#region` (`imports`, `setup`) is optional, and folds don't nest. Today's failing blocks are counted per page in `scripts/docs-examples-allowlist.json`. The check fails when a page has more failing blocks than its count, and when it has fewer, so a fix lowers the count in the same change.
- `tests/docs-guide.test.ts` fails when the three drift apart: a page missing from `toc.json` or `README.md`, a listed page with no file, a page without its `# Title`, a glossary entry whose name `GLOSSARY.md` does not define, a first mention of a glossary term that is not linked, a glossary entry whose `First explained in` line does not name its home, or an ADR reference in the user docs.
- Links (`scripts/docs-links.test.ts`): every link in `docs/guide/` and the README resolves. A relative link names a file that exists, and its anchor a `##`-or-deeper heading on that page under aihero.dev's heading-slug rule (the one `docs/guide/urls.json` uses, not GitHub's: `` ## `wt.run()` `` is `#wtrun`). An absolute `aihero.dev/sandcastle/…` link names a URL in `docs/guide/urls.json`, or one it redirects or aliases. Today's broken links are listed by page in `scripts/docs-links-allowlist.json`; the test fails on a new broken link and on a listed one that now resolves, so after fixing links, run `npm run docs:links -- --write` and commit the shrunken list.
- Reference coverage (`scripts/docs-reference-coverage.test.ts`): every public export in `api-report/` has an entry, a `##`-or-deeper heading on a page in the `Reference` group whose anchor is the export's name (`` ## `run()` `` is `run`), and every such heading names an export. Deprecated exports need none, and neither does a member of an export (a method or property, deprecated or not). Each sandbox entry point's entries sit on their own page, named like its report (`./sandboxes/docker` on `sandboxes-docker`); the main entry point's on any other Reference page. Today's gaps are listed in `scripts/docs-reference-coverage-allowlist.json`; the test fails on a new gap and on a listed name that is no longer one, so after adding or fixing entries, run `npm run docs:coverage -- --write` and commit the shrunken list.

## Agent skills

### Issue tracker

Issues live as GitHub issues in `mattpocock/sandcastle`; external PRs are also a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels. Agent provider support is detailed here. See `docs/agents/triage.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
