import { spawnSync } from "node:child_process";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Expected a test command.");
const selection: string[] = JSON.parse(process.env.PAKSHI_TEST_ARGS ?? "[]");
delete process.env.PAKSHI_TEST_ARGS;
const result = spawnSync(command, [...args, ...selection], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
