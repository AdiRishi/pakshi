# Background jobs

`@repo/jobs` sends jobs to Cloudflare Queues for the Runtime and any managed host. Module authors use the `Jobs` service from `@pakshi/runtime` instead. [Jobs and workflows](../../docs/architecture/execution.mdx) describes the behaviour they can rely on.

| Function                                                  | Use                                                                                                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `makeJobs({ database, queue, environment })`              | Create the jobs of one environment.                                                                                                       |
| `forModule(name)`                                         | The `Jobs` service for one module. `send` goes straight to the queue. `save` returns a statement for the caller's batch.                  |
| `activate(schedules, { deployment, automatic })`          | Replace the running schedules when a release goes live. An older deployment number changes nothing. Pass `automatic: false` in a preview. |
| `tick()`                                                  | Run every minute. It saves the schedules that are due and sends any saved job the queue never received.                                   |
| `deliver(job, handle)`                                    | Run one message. `false` asks the queue to try again.                                                                                     |
| `report(before)`, `retry(id)`, `runNow(module, name, id)` | Read failures and schedules, and run them by hand.                                                                                        |
| `consumeJobs(batch, run)`                                 | Acknowledge or retry each message in a Worker's `queue` handler.                                                                          |

## Set up the queues

Create one queue and a dead-letter queue with the same name and `deadLetterQueue(name)`. Bind the first as `JOBS`. Make the same Worker consume both. A message from the dead-letter queue is saved in `jobs_failures`, where staff can run it again.

The queue owns retries and delays. `packages/provision` sets ten retries, 120 seconds apart.
