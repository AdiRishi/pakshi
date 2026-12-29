import { spawnSync } from "node:child_process";

// Turbo hashes arguments after -- into every dependency. Only the test task reads and hashes these.
export function runTests(options: string[], selection: string[]) {
  const result = spawnSync("turbo", ["run", "test", ...options], {
    stdio: "inherit",
    env: {
      // Each Vitest process can start several Workers, servers or browsers of its own.
      TURBO_CONCURRENCY: "2",
      ...process.env,
      PAKSHI_TEST_ARGS: JSON.stringify(selection.length ? selection : ["--silent=passed-only"]),
    },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const separator = args.indexOf("--");
  if (separator === -1) runTests(args, []);
  else runTests(args.slice(0, separator), args.slice(separator + 1));
}
