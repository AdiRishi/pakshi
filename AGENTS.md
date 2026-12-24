# Working on Pakshi

## Lead agent

If you're handling the user's request directly, read all three sources yourself before making or delegating changes.

1. [Agent website platform](https://app.t3.codes/threads/1ce2f9ab-650b-487b-9a9c-7f195b1c174c/3fb424f5-9054-438e-928c-675b87b42601) is the original design discussion. Read every message yourself through the implementation roadmap at T3 position `2643`, inclusive. Do not delegate any part of this reading or substitute summaries for the original messages.
2. [The scratchpad](/home/arishi/.t3/scratch/2026-12-22-okay-this-is-going-to-87b42601) contains the research, prototypes, and experimental results. Start with `pakshi/README.md` and follow its links into `pakshi/experiments/`.
3. [The specification](/home/arishi/Projects/pakshi/docs/index.mdx) describes the agreed design and expected behaviour. In a different checkout, use [its copy](docs/index.mdx).

In T3 Code, use `t3_thread_read` with the two IDs after `/threads/` as `environmentId` and `threadId`, in that order. Start at `afterPosition: -1`, follow `nextPosition` and expand truncated messages. Stop at the roadmap even if `hasMore` is true. Distinguish Adi's decisions from agent proposals. Use the specification for decisions made during the subsequent review.

When delegating, include the decisions and constraints the subagent needs for its task.

## Adi's decisions

Only Adi changes these. If your work conflicts with one, stop and ask, or raise it with the lead agent. Never edit the specification to match code that departs from a decision. When a PR changes `docs/` to describe different behaviour, name the old behaviour and the reason in the PR description.

- **The site is a full backend.** Site code can read and write every record in the collections it defines, including from jobs and workflows. It decides who may see each record. Don't add ownership rules or a permission language for them. Modules protect their own invariants and expose their data, such as the form inbox and payments, only through the operations they declare.
- **One module system.** Built-in and third-party modules use the same public API, including staff operations, jobs, webhooks and Studio screens. Neither the Runtime nor Studio keeps a list of known modules.
- **Effect v4 inside, plain Promises outside.** Compose the Runtime with Effect services and layers. The site SDK installs without Effect.
- **Use the platform and libraries before writing your own.** Drizzle for queries, Cloudflare Queues for background work, Cloudflare Workflows for processes with several steps, Better Auth's handler, plugins and rate limits for sign-in, Cloudflare's rate limiters for spam and other abuse, and Alchemy for provisioning. Use a database outbox only when a committed change must guarantee follow-up work.
- **Standalone hosting never depends on Pakshi Cloud.** The same site source runs on both.
- **Studio is optional.** Everything it does goes through the staff API.
- **Follow Payload's content model and match Medusa's commerce features.** Take fields, blocks and localisation from Payload, but not its admin design. Payments support Stripe, Razorpay and MIPS.
- **No support for earlier unreleased versions of Pakshi.** Nothing is published, so change Pakshi's own schemas and APIs in place and delete the old path. Schema changes in a site, Runtime upgrades and workflows that keep running across releases are product features. Keep them.
- **Keep scope tight.** Build what the task needs. Don't add protections or options nobody asked for.
- **Leave npm publishing to Adi.**

## Subagents

If another agent assigned you a task, read the relevant [specification](docs/index.mdx) and source code. Skip the design discussion and scratchpad unless your assignment calls for them. Raise decisions that affect the wider architecture with the lead agent.

## All agents

For Effect work, read [the vendored guide](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Treat it as read-only.
