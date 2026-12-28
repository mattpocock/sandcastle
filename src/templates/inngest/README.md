# Sandcastle on Inngest

A small app that runs a Sandcastle task from a serverless API. It's a [Hono](https://hono.dev) app for [Vercel](https://vercel.com), with one [Inngest](https://www.inngest.com) function:

1. **`start`** (`step.run`) creates a Daytona sandbox, installs Claude Code if its image lacks it, clones your repo into it, starts the bundled `general` task with your prompt, and detaches. The sandbox will POST a signed finish report to this app when the work ends. The step returns the sandbox's id.
2. **`finished`** (`step.waitForEvent`) waits for the `sandcastle/run.finished` event whose `sandboxId` matches. The webhook route sends it once it has verified the report. The wait times out at the task's time limit plus 10 minutes: a backstop for a sandbox that died without reporting.
3. **`close`** (`step.run`) closes the sandbox, and returns the report. If the wait timed out, it first reads the report the sandbox wrote itself, and returns it as `unsignedReport`: nothing signed it on the way, so check it before you trust it.

The function never holds a request open while the agent works: the sandbox runs on, detached, until its deadline (the task's `deadlineMinutes`), then reports `time-limit` if it hasn't finished.

```
src/index.ts    the app Vercel serves: Inngest's endpoint and the webhook route, wired to your env
src/run.ts      the function: start, wait, close
src/webhook.ts  POST /api/sandcastle/finished/:runId, which verifies the report and sends the event
src/setup.ts    your setup: Claude Code, if missing, and the clone
src/events.ts   the events, typed
src/secret.ts   each run's webhook secret, derived from SANDCASTLE_WEBHOOK_SECRET
src/client.ts   the Inngest client
src/dev.ts      the app on localhost, for the Inngest dev server
test/           the function on Sandcastle's fake sandbox
```

## Setup

```sh
npm install
cp .env.example .env
```

Fill in `.env`:

| Variable                                         | What it is                                                                  | Where it comes from                                                                       |
| ------------------------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `INNGEST_EVENT_KEY`                              | Sends events to Inngest                                                     | Inngest dashboard, **Manage** > **Event Keys**. Not needed locally                        |
| `INNGEST_SIGNING_KEY`                            | Lets Inngest call your app, and your app check it's Inngest                 | Inngest dashboard, **Manage** > **Signing Key**. Not needed locally                       |
| `INNGEST_DEV`                                    | `1` runs against the local dev server                                       | Set it locally only; leave it unset in production                                         |
| `DAYTONA_API_KEY`                                | Creates the sandboxes. It stays in the app                                  | [Daytona dashboard](https://app.daytona.io), **API Keys**                                 |
| `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` | The agent's key, put in the sandbox's env                                   | An Anthropic API key, or `claude setup-token` for your Claude subscription                |
| `GH_TOKEN`                                       | Clones the repo, and is in the sandbox's env for the agent's `git` and `gh` | A GitHub fine-grained token with read access to the repo (and write, if the agent pushes) |
| `APP_URL`                                        | The app's public URL, which the sandbox POSTs its report to                 | Your Vercel production URL, e.g. `https://sandcastle-inngest.vercel.app`                  |
| `SANDCASTLE_WEBHOOK_SECRET`                      | The secret each run's webhook secret is derived from                        | Any long random string: `openssl rand -base64 32`                                         |

Only `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` and `GH_TOKEN` reach the sandbox (`SANDBOX_ENV_NAMES` in `src/index.ts`). The Daytona and Inngest keys and the webhook secret never do: each run's sandbox gets only its own derived secret.

## Run it locally

Run the app and the [Inngest dev server](https://www.inngest.com/docs/dev-server) side by side:

```sh
npm run dev           # the app, on http://localhost:3000
npm run dev:inngest   # the dev server, on http://localhost:8288, calling the app
```

Then send an event from the dev server's UI (**Send event**), or with `curl`:

```sh
curl -X POST http://localhost:8288/e/dev -d '{
  "name": "sandcastle/run.requested",
  "data": {
    "repo": "https://github.com/you/repo.git",
    "prompt": "Summarize this repo in three sentences."
  }
}'
```

The sandbox runs on Daytona, so it can't reach `localhost`. To get the webhook locally, put the app behind a tunnel and set `APP_URL` to the tunnel's URL. Without one, the run still ends: the wait times out, and the close step returns the report the sandbox wrote, unsigned.

## Test it

```sh
npm test
npm run typecheck
```

The tests run the function on Inngest's test engine (`@inngest/test`) and Sandcastle's fake sandbox (`@ai-hero/sandcastle/testing`): real local processes, no Daytona, Inngest or model. They cover a run that succeeds, one that hits its deadline (`time-limit`), one whose webhook never arrives (the unsigned report), and the route turning away a bad signature. The fake sandbox runs `sh`, so they need macOS, Linux or WSL.

## Deploy to Vercel

1. Push this directory to a Git repo and import it on Vercel's [**New Project**](https://vercel.com/new), or run `npx vercel deploy` here. Vercel finds the Hono app in `src/index.ts` by itself.
2. In the project's **Settings** > **Environment Variables**, add everything from `.env` except `INNGEST_DEV`. Set `APP_URL` to the production URL, then redeploy.
3. Connect it to Inngest: install the [Inngest integration for Vercel](https://vercel.com/integrations/inngest), which sets `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` and syncs each deploy, or sync it by hand in the Inngest dashboard (**Apps** > **Sync new app**) with `https://<your app>/api/inngest`.
4. Send `sandcastle/run.requested` from the Inngest dashboard, or from your code with `inngest.send(runRequested.create({ repo, prompt }))`.

Vercel's Deployment Protection puts preview deployments behind a login, which the sandbox can't pass. Point `APP_URL` at the production URL, or add a protection bypass to it.

## Limits to know

- **The start step must finish within one function call**: `vercel.json` gives it 300 seconds (the most on Vercel's Hobby plan; up to 800 on Pro). That's creating the sandbox, the setup and the task's start. If your setup installs a lot (Claude Code included), bake it into a Daytona snapshot (`daytona({ create: { snapshot: "…" } })`) instead.
- **The event carries the whole report**, unless that would go over Inngest's event size limit (256 KiB on the Free plan, 3 MiB on Pro; `MAX_EVENT_BYTES` in `src/webhook.ts`). Then the route empties each session's and process's `outputTail` and sends the rest.
- **The route answers 401 to a bad signature, and 410 to a signed report it still can't read.** The sandbox retries anything but a 2xx or a 410, until its delivery window ends.

## Make it yours

- **Another task:** `src/run.ts` starts `general`. Swap in `implement` or `review` from `@ai-hero/sandcastle/tasks`, with their inputs, and pass that task's `limits` in `src/index.ts`.
- **Another setup:** `src/setup.ts` clones the repo. Install dependencies there too, or clone more than one repo.
- **Another provider or agent:** one line each in `src/index.ts`. The provider must be detachable (`e2b()`, `modal()`, `sprites()`, `vercel()`), and the agent is any of Sandcastle's agent factories.
- **More than one task:** the function runs one. To chain them (implement, then review), have your own Inngest function send `sandcastle/run.requested` with `step.sendEvent` and wait for each run with `step.waitForEvent`, or add more start, wait and close steps to `src/run.ts`.
