# Run tasks from a serverless API with Inngest

> Pre-release: the `inngest` template may still change.

A serverless function can't wait an hour for an agent. Detach the sandbox instead: it runs on by itself, and POSTs a signed finish report when the work ends. [Inngest](https://www.inngest.com) holds the run in between, so nothing waits in a request. `sandcastle init --template inngest` scaffolds an app that does this: a [Hono](https://hono.dev) app for [Vercel](https://vercel.com), with one Inngest function that runs a [bundled task](./bundled-tasks.md) on Daytona.

```sh
npx @ai-hero/sandcastle init --template inngest
cd sandcastle-inngest
npm install
```

It writes the app into a new `sandcastle-inngest/` directory, with its own README for the keys it needs, local development with the Inngest dev server, and deploying to Vercel. The template runs Claude Code on Daytona, so `init` takes no `--agent`, `--model` or `--sandbox` for it: change either in `src/index.ts`.

## How a run goes

You send `sandcastle/run.requested` with a repo to clone and a prompt. The function runs three steps:

1. **`start`** (`step.run`) calls `createSandbox`, runs your setup (by default it clones the repo with `GH_TOKEN`), calls the task's `start`, then `sandbox.detach` with the task's `deadlineMinutes` and a `finishReport` pointing at the app. It returns the `sandboxId`.
2. **`finished`** (`step.waitForEvent`) waits for `sandcastle/run.finished` whose `sandboxId` matches, for the task's `timeLimitMinutes` plus 10 minutes.
3. **`close`** (`step.run`) reattaches with `reattachSandbox` and closes the sandbox. If the wait timed out, it first reads the report the sandbox wrote, from `status().detached.finishReport`, and returns it marked unsigned.

The webhook route, `POST /api/sandcastle/finished/:runId`, checks the report with `verifyFinishReport` and sends `sandcastle/run.finished` with `inngest.send`. A bad signature gets a 401, and a signed body it can't read gets a 410. The sandbox retries any answer but a 2xx or a 410 until its delivery window ends. Each run gets its own webhook secret, derived from `SANDCASTLE_WEBHOOK_SECRET` and the run's id, so a sandbox can only ever sign its own run's report.

```mermaid
sequenceDiagram
  participant You
  participant Inngest
  participant App as App (Vercel)
  participant Sandbox as Sandbox (Daytona)
  You->>Inngest: sandcastle/run.requested
  Inngest->>App: step start
  App->>Sandbox: create, set up, start task, detach
  App-->>Inngest: sandboxId
  Note over Inngest: step finished: waitForEvent on sandboxId
  Sandbox->>App: POST signed finish report
  App->>Inngest: sandcastle/run.finished
  Inngest->>App: step close
  App->>Sandbox: reattach, close
```

## Size limits

An Inngest event can be at most 256 KiB on the Free plan (3 MiB on Pro and Business; see [Inngest's usage limits](https://www.inngest.com/docs/usage-limits/inngest)). A finish report carries each session's and process's `outputTail`, which can be long, so when the event would be over the limit, the route empties those tails and sends the rest. Raise `MAX_EVENT_BYTES` in `src/webhook.ts` if your plan allows more.

The `start` step has one function call to create the sandbox, set it up and start the task. `vercel.json` gives it 300 seconds. Bake what your setup installs into a Daytona snapshot to keep it well under that.

## Testing it

The app comes with tests that run the function on Inngest's test engine, `@inngest/test`, and Sandcastle's fake sandbox from `@ai-hero/sandcastle/testing`: a run that succeeds, one that hits its deadline and reports `time-limit`, one whose webhook never arrives (so `close` returns the unsigned report), and the route turning away a bad signature. They start real local processes and need no Daytona, Inngest or model, so they can run in your CI. Run them with `npm test`.

## Making it yours

- **Another task:** `src/run.ts` starts `general`. Swap in `implement` or `review`, pass their inputs, and pass that task's `limits` in `src/index.ts`. Both need `gh` in the image (see [Bundled tasks](./bundled-tasks.md)).
- **Another setup:** `src/setup.ts` is where your dependencies go, after the clone.
- **Another provider:** any provider whose sandboxes detach: [E2B](./sandboxes-e2b.md), [Modal](./sandboxes-modal.md), [Fly.io Sprites](./sandboxes-sprites.md) or [Vercel](./sandboxes-vercel.md). Change `provider` in `src/index.ts`.
