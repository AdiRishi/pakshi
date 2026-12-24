import { DeploymentError, openSession, run, type Host, type Target } from "@repo/deploy";
import * as Effect from "effect/Effect";

const openDeployed = Effect.fnUntraced(function* (target: Target, host: Host) {
  const session = yield* openSession(target, async () => host, "existing");
  const output = yield* session.output;
  if (!output)
    return yield* new DeploymentError({
      message: `The first deployment of ${target.name} did not finish. Publish it again.`,
    });
  return { ...session, output };
});

/** The database and the bucket that hold the project's data. */
export function projectStorage(target: Target, host: Host) {
  return run(
    Effect.map(openDeployed(target, host), ({ output: { databaseId, filesBucketName } }) => ({
      databaseId,
      filesBucketName,
    })),
  );
}
