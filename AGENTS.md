# Working on Pakshi

## Lead agent

If you're handling the user's request directly, read all three sources yourself before making or delegating changes.

1. [Agent website platform](https://app.t3.codes/threads/1ce2f9ab-650b-487b-9a9c-7f195b1c174c/3fb424f5-9054-438e-928c-675b87b42601) is the original design discussion. Read every message yourself through the implementation roadmap at T3 position `2643`, inclusive. Do not delegate any part of this reading or substitute summaries for the original messages.
2. [The scratchpad](/home/arishi/.t3/scratch/2026-12-22-okay-this-is-going-to-87b42601) contains the research, prototypes, and experimental results. Start with `pakshi/README.md` and follow its links into `pakshi/experiments/`.
3. [The specification](/home/arishi/Projects/pakshi/docs/index.mdx) describes the agreed design and expected behaviour. In a different checkout, use [its copy](docs/index.mdx).

In T3 Code, use `t3_thread_read` with the two IDs after `/threads/` as `environmentId` and `threadId`, in that order. Start at `afterPosition: -1`, follow `nextPosition` and expand truncated messages. Stop at the roadmap even if `hasMore` is true. Distinguish Adi's decisions from agent proposals. Use the specification for decisions made during the subsequent review.

When delegating, include the decisions and constraints the subagent needs for its task.

## Subagents

If another agent assigned you a task, read the relevant [specification](docs/index.mdx) and source code. Skip the design discussion and scratchpad unless your assignment calls for them. Raise decisions that affect the wider architecture with the lead agent.

## All agents

For Effect work, read [the vendored guide](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Treat it as read-only.
