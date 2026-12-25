import * as Effect from "effect/Effect";

import type { Project } from "../platform.ts";
import { bringOnline } from "./bring-online.ts";
import { checkOwner } from "./look.ts";
import { type Step, stepsFor, type Wanted } from "./step.ts";
import { deleteProject, takeOffline } from "./take-away.ts";

export type Outcome =
  /** Cloudflare has what is wanted. `release` is `null` for a site that isn't online. */
  | { readonly status: "done"; readonly release: number | null }
  /** Nothing is wrong. Start another run, which goes on from here. */
  | { readonly status: "later"; readonly reason: string }
  /** The build can't go live, and visitors still get what they got. `reason` is for its author. */
  | { readonly status: "refused"; readonly reason: string };

const bring = Effect.fnUntraced(function* (project: Project, want: Wanted, step: Step) {
  yield* checkOwner(project);
  switch (want.state) {
    case "online":
      return yield* bringOnline(project, want, step);
    case "offline":
      yield* takeOffline(project, step);
      return { release: null };
    case "deleted":
      yield* deleteProject(project, step);
      return { release: null };
  }
});

/** It didn't answer, had enough, or had a problem of its own. */
const isPassing = (status: number) => status === 0 || status === 429 || status >= 500;

/**
 * Makes Cloudflare have what is wanted for a project. It asks for that before each step, and `null`
 * means that this run isn't the one that works on the project any more. It can stop anywhere, run
 * again at any time, and run twice at once. A failure is one of the platform, and not of the build.
 */
export const converge = Effect.fn("converge")(function* (
  project: Project,
  askWanted: Effect.Effect<Wanted | null>,
) {
  const later = (reason: string): Outcome => ({ status: "later", reason });
  const refused = ({ message }: { readonly message: string }): Effect.Effect<Outcome> =>
    Effect.succeed({ status: "refused", reason: message });
  for (;;) {
    const want = yield* askWanted;
    if (want === null) return later("Another run works on this project.");
    const outcome = yield* bring(project, want, stepsFor(want, askWanted)).pipe(
      Effect.map(({ release }): Outcome => ({ status: "done", release })),
      Effect.catchTags({
        Refused: refused,
        DefinitionRefused: refused,
        SecretsMissing: refused,
        Later: ({ reason }) => Effect.succeed(later(reason)),
        NoAnswer: ({ message }) => Effect.succeed(later(message)),
        // It starts from the beginning with what is wanted now.
        WantsOther: () => Effect.succeed(null),
      }),
      Effect.catchIf(
        (error) => error._tag === "CloudflareError" && isPassing(error.status),
        ({ message }) => Effect.succeed(later(message)),
      ),
    );
    if (outcome) return outcome;
  }
});
