---
"@ai-hero/sandcastle": minor
---

`sandcastle init --template inngest` scaffolds an app that runs a bundled task from a serverless API, in a new `sandcastle-inngest/` directory: a Hono app for Vercel with one Inngest function. Its `start` step creates a Daytona sandbox, clones the repo, starts the `general` task and detaches with a finish-report URL; a `step.waitForEvent` waits for the report, matched on the sandbox's id, until the task's time limit plus 10 minutes; and its `close` step closes the sandbox, returning the report the sandbox wrote, marked unsigned, when the wait timed out. A webhook route verifies each report with `verifyFinishReport` and sends it on as an Inngest event, dropping the output tails when the event would be over Inngest's size limit. The app comes with tests on `@inngest/test` and the fake sandbox, and a README for its keys, local development and deploying. See the new guide, "Run tasks from a serverless API with Inngest".
