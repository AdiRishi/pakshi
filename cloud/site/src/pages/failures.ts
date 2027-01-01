import { field, query } from "pakshi";

import { answerOf, readProject } from "../command/answers";
import { readFailures, readRequest } from "../projects/failures";
import { findProblems } from "../projects/projects";

/** So many of the newest are put together. */
const mostRead = 500;

/** What broke, with the same mistake only once, and what Pakshi has stopped trying. */
export const openFailures = query({
  signedIn: true,
  input: { name: field.text() },
  run: ({ input, account }) =>
    readProject(account, input.name, "failures.read", async (project) => {
      const [found, { problems }] = await Promise.all([
        answerOf(() => readFailures(project, mostRead)),
        findProblems(project),
      ]);
      /** `null` if nobody can say now. The log knows nothing about these. */
      const givenUp =
        problems?.map(({ what, count, at }) => ({ what, count, at: new Date(at) })) ?? null;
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
    }),
});

/** Everything that the log has about one request or one job. */
export const openRequest = query({
  signedIn: true,
  input: { name: field.text(), request: field.text() },
  run: ({ input, account }) =>
    readProject(account, input.name, "failures.read", async (project) => {
      return answerOf(async () => {
        const { lines } = await readRequest(project, input.request);
        return { lines: lines.map(({ at, ...line }) => ({ ...line, at: new Date(at) })) };
      });
    }),
});
