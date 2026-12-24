# Background jobs

`@repo/jobs` sends jobs to Cloudflare Queues for the Runtime and any managed host. Module authors use the `Jobs` service from `@pakshi/runtime` instead. [Jobs and workflows](../../docs/architecture/execution.mdx) describes the behaviour they can rely on.

| Function                                                                 | Use                                                                                                                                                                                                   |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `makeJobs({ database, queue, schedules })`                               | Create the jobs of one site.                                                                                                                                                                          |
| `forModule(name)`                                                        | The `Jobs` service for one module. `send` goes straight to the queue. `save` returns a statement for the caller's batch, and takes a later time in `at` and a `key` for work that may be saved again. |
| `tick(chore)`                                                            | Run every minute. It saves the schedules that are due, sends any saved job the queue never received, deletes failures after 30 days, and runs the chore if its condition holds.                       |
| `deliver(job, handle)`                                                   | Run one message. `false` asks the queue to try again.                                                                                                                                                 |
| `report(before)`, `retry(id)`, `dismiss(id)`, `runNow(module, name, id)` | Read failures and schedules, run them by hand, and delete a failure.                                                                                                                                  |
| `consumeJobs(batch, run)`                                                | Acknowledge or retry each message in a Worker's `queue` handler.                                                                                                                                      |
| `jobQueue(site)`, `queueOwner(queue)`                                    | Name a site's queue, and find the site of a queue or its dead-letter queue.                                                                                                                           |

## Set up the queues

Create one queue and a dead-letter queue with the same name and `deadLetterQueue(name)`. Bind the first as `JOBS`. Make the same Worker consume both. A message from the dead-letter queue is saved in `jobs_failures`, where staff can run it again.

The queue allows ten retries, from `jobRetries`. `consumeJobs` waits 20 seconds before the first one and doubles the wait each time.
