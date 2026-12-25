import { spawn } from "node:child_process";

import { expect, onTestFinished } from "vitest";

/** Without this, Vite would take the site for one that is being tested. */
export const siteEnv = { ...process.env, VITEST: "", NO_COLOR: "1" };

/** Runs `vite dev` in the folder of a site until the test ends, and reads what it prints. */
export async function startDev(cwd: string, ...options: readonly string[]) {
  let terminal = "";
  const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "dev", ...options], {
    cwd,
    env: siteEnv,
  });
  onTestFinished(() => void vite.kill());
  vite.stdout.on("data", (text) => (terminal += text));
  vite.stderr.on("data", (text) => (terminal += text));
  const see = (text: RegExp | string) =>
    expect.poll(() => terminal, { timeout: 20_000 }).toMatch(text);

  await see(/Studio:.*\n/u);
  const addressOf = (name: string) =>
    new RegExp(String.raw`${name}:\s+(http:\S+?)/?\n`, "u").exec(terminal)?.[1] ?? "";
  return {
    address: addressOf("Local"),
    studio: addressOf("Studio"),
    see,
    printed: () => terminal,
  };
}
