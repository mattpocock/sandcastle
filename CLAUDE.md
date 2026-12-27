Use `npm run typecheck` for type checking. Before you finish a change, run `npm test`, then the `verify` skill on the agent × sandbox combination it touches.

`tsc` is TypeScript 7 (the `@typescript/native` alias of `typescript@7`). The `typescript` package name is an alias of `@typescript/typescript6`, because TypeScript 7 has no JS API and tsup's declaration build still `require`s one. Don't import `typescript` in our own code, and drop the alias once tsup no longer needs it.

Releasing: before merging the changesets **Version Packages** PR, run `npm run test:local` (real Docker and Podman; CI never runs it). See [docs/agents/releasing.md](./docs/agents/releasing.md).

Check [./GLOSSARY.md](./GLOSSARY.md) for terminology questions.

For user-facing changes, add a changeset to `.changeset`. Check all changesets there first to see if there are duplicates. We use `@changesets/cli`, but you can create/edit the file manually. Make all bugfixes `patch`, all new features or breaking changes `minor` (since we're pre-1.0). Use `package.json#name` for the name.

When changing public-facing behavior, check the user docs in `docs/guide/` to see if they need updating.

## User docs

The user docs are the markdown pages in `docs/guide/`. [aihero.dev/sandcastle](https://www.aihero.dev/sandcastle) renders them as a docs site, and `README.md` links to them. Every merge to `main` goes live, so each change leaves the site coherent.

### The four parts

The docs have four parts, and each owns one kind of fact:

- **Quick start**: the toc's `start` page, and the only one. It goes from install through `sandcastle init` to running the TypeScript file init scaffolds. It teaches nothing: every concept links to its home in Learn, and every export to its Reference entry.
- **Learn**: the reader's first journey. It owns what each concept is, why it exists, and the order to learn it.
- **Guides**: one task each, titled the way a developer searches ("Run Sandcastle with Docker"). A Guide owns the steps of its task and explains no concept.
- **Reference**: one hand-written entry per public export, CLI command and flag, config directory file and environment variable. It owns what each one does.

A page's part is its `toc.json` group: the `start` page is the Quick start, and the groups titled `Guides` and `Reference` are those parts. Any other group counts as Learn, so today's pages and the new ones both work.

### One home per fact

A fact lives in exactly one place, its home. Every other page links there, with at most a one-line gloss. When content moves, remove it from its old page in the same change, and delete a page once it is empty (with a redirect, below).

`GLOSSARY.md` is the source of terms. The prose uses its terms exactly, in one sense each. There is no glossary page in the docs, and no page per term: Learn draws its concepts from `GLOSSARY.md` without one heading per term.

### Learn

Learn is one page per section, in this order:

1. Why Sandcastle: the problem (agents you can leave alone), host, agent, sandbox, `run()`. The only section that sells.
2. The pieces of a run: agent provider, sandbox provider, prompt, iteration, config directory, agent logins and env.
3. Kinds of sandbox: bind-mount, isolated, native, no-sandbox, image and build-image.
4. Where commits land: branch strategy, worktree, source branch, target branch.
5. Hooks: host hooks, sandbox hooks.
6. Prompts in depth: prompt template, prompt argument, built-in prompt arguments, shell expressions.
7. Loops, tasks and timeouts: task, issue tracker and init templates, completion signal, idle timeout.
8. Sessions and structured output: agent session, session resume, structured output.
9. Watching a run: run logs.
10. Beyond `run()`: reusable sandbox (`createSandbox()`).

A concept's home is a heading with a stable anchor. Never mention a concept before its home; where a mention can't be avoided, keep it to a name and a link.

Each section runs problem → concept → working example → what it unlocks: it opens with something the reader tries to do, introduces the concept as the answer, shows it solving the problem, and points to the sections that build on it.

Depth a first-time reader can skip (edge cases, leaves such as `maxRetries` or session fork) goes in an aside: a collapsible block, closed by default. Write it as a `<details>` element whose first line is a `<summary>` naming the question it answers, with a blank line after the `<summary>` line and before `</details>` so the Markdown inside renders.

### Reference entries

An entry is a `##`-or-deeper heading on a page in the `Reference` group, whose anchor is the export's name under aihero.dev's heading-slug rule (`` ## `run()` `` is `run`). It holds the signature, what it does (parameters, return value, errors) and at least one link to Learn. Each sandbox entry point's entries sit on their own page, named like its API report (`./sandboxes/docker` on `sandboxes-docker`); the main entry point's sit on any other Reference page. Deprecated exports need no entry, and neither does a member of an export.

An export's TSDoc is a one-sentence summary plus `@see {@link https://www.aihero.dev/sandcastle/<page>#<anchor>}` to its entry, so the entry is the full story's one home. A member's TSDoc is one sentence. Deprecated exports and members keep their `@deprecated` note.

### Pages, toc and README

- A page is `docs/guide/<slug>.md`, and its file name is its URL: `docs/guide/prompts.md` is `aihero.dev/sandcastle/prompts`. The first line is its `# Title`; its sections are `##` and below.
- `docs/guide/toc.json` orders the menu. `start` is the Quick start, and `groups` lists every other page on the menu as `{ "title": "...", "pages": ["slug", ...] }`, in menu order: Learn, then `Guides`, then `Reference`. `offMenu` lists the pages that render but stay off the menu.
- To add a page, write the file, add its slug to `toc.json`, and link it from the Documentation list in `README.md`. Renaming or removing a page touches the same three places, plus `urls.json`.
- Off-menu pages render on the site and are in `urls.json`, but stay out of the menu, the pager and the README. The checks count them as Guides. Today they are the agent × sandbox pages, `guide-<agent>-<sandbox>.md`: `npm run docs:pairs` generates them, the `offMenu` list, and the section each provider Guide ends with, from `scripts/docs-pairs/` (one template, and a data file per provider). Never edit them by hand: change the template or the data, rerun it, then `npm run docs:urls` and `npm run format`. `scripts/docs-pairs.test.ts` fails when they differ from what it generates.
- Link between pages with relative paths (`./prompts.md#built-in-prompt-arguments`), and to other repo files relative to the page (`../../src/sandboxes/docker.ts`).
- Never reference ADRs from the user docs (`docs/guide/`, `README.md`): no `docs/adr/` links, no "ADR 0018". Keep any reasoning a reader needs in plain words.
- `tests/docs-guide.test.ts` fails when a page is missing from `toc.json`, a menu page is missing from `README.md`, an off-menu page is in it, a listed page has no file, a page lacks its one `# Title`, or the user docs reference an ADR.

### Examples and folds

Every fenced block in `docs/guide/` and the README has a language. TypeScript blocks (`ts`, `typescript`) are code, and each is type-checked as its own module against `src/` (`@ai-hero/sandcastle` and its `sandboxes/*` entry points resolve there), so write complete examples, imports included. Mark everything else with a non-code language (`bash`, `text`, `markdown`).

Never cut lines with `// ...`: that fails the check. Fold them instead, between two whole-line marker comments, which aihero.dev renders collapsed:

```ts
// #region imports
import { run } from "@ai-hero/sandcastle";
// #endregion
```

The label after `#region` (`imports`, `setup`) is optional, and folds don't nest.

### The five checks and their allowlists

Each check is a test in the `tooling` project, with a committed allowlist of today's failures. A check fails on a failure its allowlist lacks, and on a listed failure that no longer happens. Every docs change must shrink at least one allowlist and grow none.

| Check       | Test                                      | Fails on                                                                                                                                                                     | Allowlist                                                              | Rewrite it with                       |
| ----------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------- |
| Examples    | `scripts/docs-examples.test.ts`           | a TypeScript block that doesn't compile, or has a `// ...` gap                                                                                                               | `scripts/docs-examples-allowlist.json`, a failing-block count per page | edit the count by hand                |
| Coverage    | `scripts/docs-reference-coverage.test.ts` | an export, CLI command or flag, config directory file or env var with no entry; an entry that names none of these                                                            | `scripts/docs-reference-coverage-allowlist.json`, names                | `npm run docs:coverage -- --write`    |
| Cross-links | `scripts/docs-cross-links.test.ts`        | an inline-code export mention in the Quick start, Learn or a Guide that doesn't link to its entry (every mention, not only the first); an entry with no link to Learn        | `scripts/docs-cross-links-allowlist.json`, a count per page            | `npm run docs:cross-links -- --write` |
| Links       | `scripts/docs-links.test.ts`              | a relative link to a missing file or heading, or an `aihero.dev/sandcastle/…` link (in the docs or a comment in `src/`) to a URL `urls.json` doesn't list, redirect or alias | `scripts/docs-links-allowlist.json`, broken links per page             | `npm run docs:links -- --write`       |
| Redirects   | `scripts/docs-urls.test.ts`               | a stale `urls.json`, or a URL that left it with no redirect or alias                                                                                                         | none: it must pass                                                     | `npm run docs:urls`                   |

Anchors follow aihero.dev's heading-slug rule, not GitHub's: `` ## `wt.run()` `` is `#wtrun`.

### Redirects and aliases

`docs/guide/urls.json` lists every URL the docs publish: each page (`prompts`) and each heading anchor (`prompts#built-in-prompt-arguments`). After adding, renaming or removing a page or heading, run `npm run docs:urls` and commit the result. A URL that leaves the list needs a home first, or the command refuses:

- A page that left gets a redirect, `"old-page": "new-page"`, under `redirects`. Redirect to a page, never an anchor: the reader keeps the anchor they came with.
- An anchor that left, including each anchor of a page that left, gets an alias, `"old-page#old-anchor": "new-page#new-anchor"`, under `aliases`.
- A page or anchor with no new home points at its nearest parent page (`"run#old-option": "run"`).
- Redirects and aliases stay for good, and must point at a URL in the list. A later change may retarget one to a better home. aihero.dev reads them from this file.

### The style review

Before finishing a docs change, review each changed page, yourself or with a fresh agent, and fix what it finds:

- a sentence that hedges, or holds two ideas;
- a term used outside its `GLOSSARY.md` sense, or a synonym where `GLOSSARY.md` has a term;
- a fact restated where it should link to its home;
- a section that skips its problem, or mentions a concept before its home.

## Agent skills

### Issue tracker

Issues live as GitHub issues in `mattpocock/sandcastle`; external PRs are also a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels. Agent provider support is detailed here. See `docs/agents/triage.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` at the repo root. See `docs/agents/domain.md`.

### Decisions

Recorded in [mattpocock/sandcastle-decisions](https://github.com/mattpocock/sandcastle-decisions), the source of truth for why the code is shaped as it is. When the user settles a choice, or you make one for them, **record** it. Before you record a decision or merge a PR, read `docs/agents/decisions.md`.
