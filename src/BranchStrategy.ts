/**
 * Branch strategy types — where a run's commits land.
 */

/**
 * The branch strategy that commits straight to the host's current branch.
 *
 * @see {@link https://www.aihero.dev/sandcastle/branch-strategy-types#headbranchstrategy}
 */
export interface HeadBranchStrategy {
  readonly type: "head";
}

/**
 * The branch strategy that commits on a temporary branch, then merges it into `HEAD`.
 *
 * @see {@link https://www.aihero.dev/sandcastle/branch-strategy-types#mergetoheadbranchstrategy}
 */
export interface MergeToHeadBranchStrategy {
  readonly type: "merge-to-head";
}

/**
 * The branch strategy that commits on a branch you name.
 *
 * @see {@link https://www.aihero.dev/sandcastle/branch-strategy-types#namedbranchstrategy}
 */
export interface NamedBranchStrategy {
  readonly type: "branch";
  readonly branch: string;
  /** The git ref a new branch starts from, `HEAD` by default. */
  readonly baseBranch?: string;
}

/**
 * The branch strategies a bind-mount sandbox provider accepts.
 *
 * @see {@link https://www.aihero.dev/sandcastle/branch-strategy-types#bindmountbranchstrategy}
 */
export type BindMountBranchStrategy =
  | HeadBranchStrategy
  | MergeToHeadBranchStrategy
  | NamedBranchStrategy;

/**
 * The branch strategies an isolated sandbox provider accepts.
 *
 * @see {@link https://www.aihero.dev/sandcastle/branch-strategy-types#isolatedbranchstrategy}
 */
export type IsolatedBranchStrategy =
  | MergeToHeadBranchStrategy
  | NamedBranchStrategy;

/**
 * The branch strategies the no-sandbox provider accepts.
 *
 * @see {@link https://www.aihero.dev/sandcastle/branch-strategy-types#nosandboxbranchstrategy}
 */
export type NoSandboxBranchStrategy =
  | HeadBranchStrategy
  | MergeToHeadBranchStrategy
  | NamedBranchStrategy;

/**
 * Where a run's commits land: on `HEAD`, merged into `HEAD`, or on a named branch.
 *
 * @see {@link https://www.aihero.dev/sandcastle/branch-strategy-types#branchstrategy}
 */
export type BranchStrategy =
  | BindMountBranchStrategy
  | IsolatedBranchStrategy
  | NoSandboxBranchStrategy;
