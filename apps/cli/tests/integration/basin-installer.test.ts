import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { openFolder } from "../run-command.ts";

const fixture = new URL("../basin-cloudflare.ts", import.meta.url).href;
const account = "1".repeat(32);

it.for([
  ["apply", "occupied", "occupied"],
  ["destroy", "foreign", "unsafe"],
] as const)(
  "refuses to %s an R2 bucket the installation does not own",
  async ([action, scenario, error], { onTestFinished }) => {
    const folder = await openFolder(onTestFinished);
    await promisify(execFile)(
      process.execPath,
      [
        "--import",
        fixture,
        fileURLToPath(import.meta.resolve("#basin-installer")),
        JSON.stringify({ account, kind: "host", name: "club", action }),
      ],
      {
        cwd: folder.path,
        env: {
          CI: "true",
          HOME: folder.path,
          ALCHEMY_HOME: folder.path,
          CLOUDFLARE_ACCOUNT_ID: account,
          CLOUDFLARE_API_TOKEN: "fixture",
          SCENARIO: scenario,
        },
      },
    );
    expect(JSON.parse(await folder.read("outcome.json"))).toEqual({ error });
    await expect(folder.read("unexpected")).rejects.toThrow("ENOENT");
  },
);
