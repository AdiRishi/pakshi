import { spawnSync } from "node:child_process";

// Turbo hashes arguments after -- into every dependency. Only the test task reads and hashes these.
export function runTests(options: string[], selection: string[]) {
  const result = spawnSync("turbo", ["run", "test", ...options], {
    stdio: "inherit",
    env: {
      ...process.env,
      PAKSHI_TEST_ARGS: selection.length ? JSON.stringify(selection) : undefined,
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
