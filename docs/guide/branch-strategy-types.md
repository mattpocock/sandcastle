# Branch strategy types

The types of the `branchStrategy` option. [Branch strategies](./branch-strategies.md) teaches what each strategy does and when to pick it.

## `BranchStrategy`

```ts
// #region imports
import type {
  BindMountBranchStrategy,
  IsolatedBranchStrategy,
  NoSandboxBranchStrategy,
} from "@ai-hero/sandcastle";
// #endregion

type BranchStrategy =
  | BindMountBranchStrategy
  | IsolatedBranchStrategy
  | NoSandboxBranchStrategy;

// #region check
import type { BranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<BranchStrategy, Source> = true;
// #endregion
```

Any branch strategy: a [`HeadBranchStrategy`](#headbranchstrategy), a [`MergeToHeadBranchStrategy`](#mergetoheadbranchstrategy) or a [`NamedBranchStrategy`](#namedbranchstrategy). It is the type of the `branchStrategy` option on `run()`. A run rejects a strategy its sandbox provider's kind doesn't accept, and without one it uses the kind's default.

Learn: [Choosing a strategy](./branch-strategies.md#choosing-a-strategy).

## `BindMountBranchStrategy`

```ts
// #region imports
import type {
  HeadBranchStrategy,
  MergeToHeadBranchStrategy,
  NamedBranchStrategy,
} from "@ai-hero/sandcastle";
// #endregion

type BindMountBranchStrategy =
  | HeadBranchStrategy
  | MergeToHeadBranchStrategy
  | NamedBranchStrategy;

// #region check
import type { BindMountBranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<BindMountBranchStrategy, Source> = true;
// #endregion
```

The branch strategies a [`BindMountSandboxProvider`](./sandbox-provider-api.md#bindmountsandboxprovider) accepts: all three. The default is `head`.

Learn: [Choosing a strategy](./branch-strategies.md#choosing-a-strategy).

## `IsolatedBranchStrategy`

```ts
// #region imports
import type {
  MergeToHeadBranchStrategy,
  NamedBranchStrategy,
} from "@ai-hero/sandcastle";
// #endregion

type IsolatedBranchStrategy = MergeToHeadBranchStrategy | NamedBranchStrategy;

// #region check
import type { IsolatedBranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<IsolatedBranchStrategy, Source> = true;
// #endregion
```

The branch strategies an [`IsolatedSandboxProvider`](./sandbox-provider-api.md#isolatedsandboxprovider) accepts: every strategy but `head`, since the agent can't write to the host directly. The default is `merge-to-head`.

Learn: [Choosing a strategy](./branch-strategies.md#choosing-a-strategy).

## `NoSandboxBranchStrategy`

```ts
// #region imports
import type {
  HeadBranchStrategy,
  MergeToHeadBranchStrategy,
  NamedBranchStrategy,
} from "@ai-hero/sandcastle";
// #endregion

type NoSandboxBranchStrategy =
  | HeadBranchStrategy
  | MergeToHeadBranchStrategy
  | NamedBranchStrategy;

// #region check
import type { NoSandboxBranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<NoSandboxBranchStrategy, Source> = true;
// #endregion
```

The branch strategies a [`NoSandboxProvider`](./sandbox-provider-api.md#nosandboxprovider) accepts: all three. The default is `head`.

Learn: [Choosing a strategy](./branch-strategies.md#choosing-a-strategy).

## `HeadBranchStrategy`

```ts
interface HeadBranchStrategy {
  readonly type: "head";
}

// #region check
import type { HeadBranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<HeadBranchStrategy, Source> = true;
// #endregion
```

The head strategy: the agent writes straight to the host working directory, with no worktree.

Learn: [How it works](./branch-strategies.md#how-it-works).

## `MergeToHeadBranchStrategy`

```ts
interface MergeToHeadBranchStrategy {
  readonly type: "merge-to-head";
}

// #region check
import type { MergeToHeadBranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<MergeToHeadBranchStrategy, Source> = true;
// #endregion
```

The merge-to-head strategy: the agent works on a temporary branch in a worktree, which Sandcastle merges back to HEAD when the run ends.

Learn: [How it works](./branch-strategies.md#how-it-works).

## `NamedBranchStrategy`

```ts
interface NamedBranchStrategy {
  readonly type: "branch";
  readonly branch: string;
  readonly baseBranch?: string;
}

// #region check
import type { NamedBranchStrategy as Source } from "@ai-hero/sandcastle";
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const matches: Equal<NamedBranchStrategy, Source> = true;
// #endregion
```

The `branch` strategy: commits land on the branch named `branch`, in a worktree.

- `branch`: the branch to commit to. Sandcastle creates it when it doesn't exist.
- `baseBranch`: the git ref a new `branch` starts from. It defaults to `HEAD`, and is ignored when `branch` already exists. Sandcastle doesn't fetch it first.

Learn: [How it works](./branch-strategies.md#how-it-works).
