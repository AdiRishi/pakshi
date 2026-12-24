# Working on Pakshi

## Start here

The code and its tests say what Pakshi does. This file says what must stay true, and [ROADMAP.md](ROADMAP.md) says what is left.

`docs/` is part of the product, not a plan. It's the public website: a front page that says what Pakshi is, the page that owners give to their own agents, and the guides that `pakshi docs` prints. Change a guide when you change what it describes. Before you change what is stored on a live site, read [the rules for it](packages/deploy/README.md#keep-existing-sites-working).

Two older sources say what Adi wanted from Pakshi and why. Look things up there when a task needs it, for example before you build something from "Later" in the roadmap or question why something exists. Both are from before Pakshi was built. Where the code differs from what Adi asked for, tell Adi instead of assuming the code is right.

- [Agent website platform](https://app.t3.codes/threads/1ce2f9ab-650b-487b-9a9c-7f195b1c174c/3fb424f5-9054-438e-928c-675b87b42601) is the original design discussion with Adi. The design ends at position `2643`. A review by other agents follows, where Adi's own messages settle a few more points. In T3 Code, use `t3_thread_search` or `t3_thread_read` with the two IDs after `/threads/` as `environmentId` and `threadId`, in that order. Distinguish Adi's decisions from agent proposals.
- [The design notes](/home/arishi/.t3/scratch/2026-12-22-okay-this-is-going-to-87b42601/pakshi/README.md) were written during that discussion.

When delegating, include the decisions and constraints the subagent needs for its task.

## Product rules

These say what Pakshi is. Only Adi changes them. If your work conflicts with one, stop and ask, or raise it with the lead agent. Never change a test or a guide to match code that breaks a rule.

- **The site is a full backend.** Site code can read and write every record in the collections it defines, including from jobs and workflows. It decides who may see each record. Don't add ownership rules or a permission language for them. Modules protect their own invariants and expose their data, such as the form inbox and payments, only through the operations they declare.
- **One module system.** Built-in and third-party modules use the same public API, including staff operations, jobs, webhooks and Studio screens. Neither the Runtime nor Studio keeps a list of known modules.
- **Plain Promises for sites.** The site SDK installs without Effect.
- **Standalone hosting never depends on Pakshi Cloud.** The same site source runs on both.
- **Studio is optional.** Everything it does goes through the staff API.
- **Follow Payload's content model and match Medusa's commerce features.** Take fields, blocks and localisation from Payload, but not its admin design. Payments support Stripe, Razorpay and MIPS.

## Technology choices

Adi is reviewing these, so they may change. Follow them in new work until then. If one makes the code worse, say so and suggest what to use instead, but don't replace it without asking.

- Effect v4 for Pakshi's own code. Compose the Runtime with Effect services and layers.
- Drizzle for queries.
- Cloudflare Queues for background work, and Cloudflare Workflows for processes with several steps. Use a database outbox only when a committed change must guarantee follow-up work.
- Better Auth's handler, plugins and rate limits for sign-in.
- Cloudflare's rate limiters for spam and other abuse.
- Alchemy for provisioning.

## Subagents

If another agent assigned you a task, read the code and the tests it touches. Skip the design discussion and the design notes unless your assignment calls for them. Raise decisions that affect the wider architecture with the lead agent.

## All agents

- **Use the platform and libraries before writing your own.**
- **Keep scope tight.** Build what the task needs. Don't add protections or options nobody asked for.
- **No support for earlier unreleased versions of Pakshi.** Nothing is published, so change Pakshi's own schemas and APIs in place and delete the old path. Schema changes in a site, Runtime upgrades and workflows that keep running across releases are product features. Keep them.
- **Explain changed behaviour.** When a PR changes behaviour that a test or a guide describes, name the old behaviour and the reason in the PR description.
- **Leave npm publishing to Adi.**

For Effect work, read [the vendored guide](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Treat it as read-only.
