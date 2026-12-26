import { field, query } from "pakshi";

import { answerOf, orNotFound } from "../command/answers";
import { openProjectFor } from "../people/people";
import { readFailures, readRequest } from "../projects/failures";
import { findProblems } from "../projects/projects";

/** So many of the newest are put together. */
const mostRead = 500;

/** What broke, with the same mistake only once, and what Pakshi has stopped trying. */
export const openFailures = query({
  signedIn: true,
  input: { name: field.text() },
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    const [found, { problems }] = await Promise.all([
      answerOf(() => readFailures(project, mostRead)),
      findProblems(project),
    ]);
    const givenUp = (problems ?? []).map(({ what, count, at }) => ({
      what,
      count,
      at: new Date(at),
    }));
    if ("problem" in found) return { problem: found.problem, givenUp };
    const alike = Map.groupBy(found.failures, ({ by, what, operation, module, kind, place }) =>
      JSON.stringify([by, what, operation, module, kind, place]),
    );
    return {
      givenUp,
      total: found.total,
      /** The newest of each, and they are the newest first. */
      failures: [...alike.values()].flatMap((all) =>
        all.slice(0, 1).map(({ at, ...newest }) => ({
          ...newest,
          at: new Date(at),
          count: all.length,
        })),
      ),
    };
  },
});

/** Everything that the log has about one request or one job. */
export const openRequest = query({
  signedIn: true,
  input: { name: field.text(), request: field.text() },
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    return answerOf(async () => {
      const { lines } = await readRequest(project, input.request);
      return { lines: lines.map(({ at, ...line }) => ({ ...line, at: new Date(at) })) };
    });
  },
});
