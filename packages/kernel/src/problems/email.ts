import { write } from "@repo/definition/texts";
import { Call, defineEmail, Studio } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Problem } from "../attention/problems.ts";
import { forStaff } from "../texts/staff/index.ts";

interface Problems {
  readonly site: string;
  /** Those that this reader can do something about, the latest first. */
  readonly all: readonly Problem[];
  /** Studio's first page, which has all of them. */
  readonly page: string;
}

/** Enough to see how bad it is. */
const most = 10;

/** The latest of each kind comes before the second one of any, so that many of one don't hide another. */
const inTurns = (all: readonly Problem[]) =>
  [...Map.groupBy(all, ({ kind }) => kind).values()]
    .flatMap((alike) => alike.map((problem, turn) => ({ problem, turn })))
    .toSorted((one, other) => one.turn - other.turn)
    .map(({ problem }) => problem);

export const problemsEmail = defineEmail({
  id: "problems.told",
  to: "staff",
  title: forStaff.said("problems.email"),
  when: forStaff.said("problems.when"),
  says: forStaff,
  texts: {
    subject: "problems.subject",
    heading: "problems.heading",
    opening: "problems.opening",
    button: "problems.open",
  },
  labels: { site: forStaff.said("problems.site") },
  write: ({ site, all, page }: Problems, reader) => {
    const others = all.length - most;
    return {
      values: { site },
      url: page,
      parts: [
        {
          things: inTurns(all)
            .slice(0, most)
            .map(({ title, detail }) => ({
              title: write(title, reader),
              detail: write(detail, reader),
            })),
        },
        ...(others > 0 ? [{ small: forStaff.in(reader)("problems.more", { count: others }) }] : []),
        { small: forStaff.in(reader)("problems.until") },
      ],
    };
  },
  example: Effect.gen(function* () {
    const failed: Problem = {
      kind: "event:order.paid:Send the ticket",
      needs: "settings.edit",
      title: forStaff.said("job.handler", { name: "Send the ticket" }),
      detail: forStaff.said("problems.again"),
      at: 0,
    };
    return {
      site: (yield* Call).release.definition.name,
      page: (yield* Studio).linkTo("/"),
      all: [failed],
    };
  }),
});
