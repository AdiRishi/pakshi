# Run jobs in a Runtime Worker

Use `@repo/jobs` in trusted Runtime code. Give each environment its own D1 database and a stable environment ID. Use an immutable release ID for `revision`. A hostname can move to another site.

## Register handlers and schedules

Register one handler for each event version this release accepts. The Runtime checks the saved JSON against the schema before calling `run`. Give the site callback a fresh SDK client without a visitor session.

```ts
import { defineHandler, makeJobs, ScheduleEvent } from "@repo/jobs";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const jobs = makeJobs({
  db,
  environmentId,
  revision,
  preview,
  handlers: [
    defineHandler({
      name: "checkout.paid",
      version: 1,
      schema: Schema.Struct({ checkout: Schema.NonEmptyString }),
      run: ({ deliveryId, payload }) =>
        Effect.promise(() => site.createJournal(payload.checkout, deliveryId)),
    }),
    defineHandler({
      name: "send-report",
      version: 1,
      schema: ScheduleEvent,
      run: ({ deliveryId, payload }) => Effect.promise(() => site.sendReport(payload, deliveryId)),
    }),
  ],
  schedules: [
    {
      name: "weekly-groups",
      cron: "0 9 * * MON",
      timezone: "Europe/London",
      handler: "send-report",
      version: 1,
    },
  ],
});
```

1. Run `jobs.initialize()` to create the tables. You can repeat this step during staging.
2. Run `jobs.configure(deployment)` when the host activates a release, including a rollback. Use the host's increasing deployment number. An earlier or repeated number leaves the configuration unchanged, even if the last release removed every handler. Only the host can select a deployment. Local development can omit the number during a serial reload.
3. If configuration fails with `InvalidJobsConfig`, fix the declaration before activation. The previous configuration remains in D1.

An unchanged schedule keeps its next UTC time across releases. Changing the cron expression or time zone starts a new series after activation. A repeated local minute runs at its first occurrence. A missing local minute never runs.

## Save work with a purchase

Place `prepare` immediately after the write it depends on. With `onlyIfChanged`, SQLite checks that the preceding statement changed one row.

```ts
await db.batch([
  savePurchase,
  jobs.prepare(
    {
      handler: "checkout.paid",
      version: 1,
      key: checkoutId,
      payload: { checkout: checkoutId },
    },
    { onlyIfChanged: true },
  ),
]);
```

For an independent event, run `jobs.enqueue(event)`. The first insert returns `true`. A replay with the same environment, handler, and key returns `false` and keeps the original payload and version.

## Wake the Worker and recover missed work

After a commit, notify the queue with the environment ID. Run `jobs.drain()` on each notification. On the regular recovery scan, run `jobs.tick()` before `jobs.drain()` even if the queue is empty.

Each turn processes up to ten items with a five-second budget. If either result has `more: true`, request another turn. A full turn can request one extra check. A tick writes each delivery and advances its schedule in one D1 batch.

Previews pause automatic runs. To test a schedule, run `jobs.trigger(name, key)`, then drain. Reuse the same key if the reply is lost. Manual runs leave the automatic schedule unchanged. The handler receives `name`, `timezone`, the UTC ISO string `scheduledAt`, and `manual` in its payload.

Use `deliveryId` as the downstream idempotency key. A Worker can lose a reply after the handler succeeds. Each attempt holds a 30-second lease. Retries wait one minute, five minutes, 30 minutes, two hours, and eight hours. A lost reply must also outlast the lease.

## Inspect and retry deliveries

Check the caller's diagnostic permission before running `jobs.list({ status, before })`. Both filters are optional. The result contains up to 100 deliveries, newest first. Use the last delivery ID as `before` for the next page. The list omits payloads, event keys, actor IDs, and provider error text.

- A `paused` delivery resumes when a compatible release accepts the saved version.
- A `failed` delivery needs a staff retry. Check the caller's repair permission separately. Run `jobs.retry(deliveryId, actorId)` and notify the queue if it returns `true`. The same batch saves the actor and previous failure. The next attempt keeps its delivery ID and cumulative attempt number.

Treat `job_deliveries`, `job_retries`, `job_config`, `job_deployments` and `job_schedules` as private recovery evidence. Keep restored copies separate from live consumers until the operator reconciles external effects.
