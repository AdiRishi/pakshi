import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { answerPassedOn, listen } from "@repo/cloud-projects/testing/listen";
import { openOwnSite, siteOf } from "@repo/cloud-projects/testing/own-site";
import { passOnCode } from "@repo/cloud-projects/testing/pass-on";
import { accountId, noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import { expect, it, onTestFinished } from "vitest";

import { workspace } from "../../node/dev-server";

const minute = 60_000;

/** A site online in its owner's account, and its folder, in which the built command runs. */
async function openShop() {
  const { account, deploy } = openOwnSite("shop");
  const build = siteOf("shop");
  await deploy(build);
  const [database] = account.databases.values();
  if (!database) throw new Error("The site has no database.");
  fillShop(database.sql, account.files, 5, build.definition);

  const server = await listen((request) => answerPassedOn(request, account.fetch));
  onTestFinished(server.stop);
  const folder = await mkdtemp(join(tmpdir(), "pakshi-e2e-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const domains = ["cloudflare.com", "workers.dev"];
  await writeFile(join(folder, "redirect.mjs"), passOnCode({ to: server.address, domains }));
  await writeFile(
    join(folder, "package.json"),
    JSON.stringify({ dependencies: { pakshi: "1.0.0" } }),
  );
  await writeFile(
    join(folder, "pakshi.json"),
    JSON.stringify({ account: accountId, name: "shop" }),
  );
  const pakshi = async (...args: readonly string[]) => {
    const command = ["--import", "./redirect.mjs", join(workspace, "apps/cli/dist/index.js")];
    const child = spawn(process.execPath, [...command, ...args], {
      cwd: folder,
      env: { HOME: folder, CLOUDFLARE_API_TOKEN: account.token },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const [answer, problem, [code]] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      once(child, "close"),
    ]);
    return { answer, problem, code };
  };
  return { sql: database.sql, database, pakshi };
}

/** The command in a text as somebody copies it: between backticks, or on a line of its own. */
const printed = (words: string) =>
  (/`npx pakshi (.+)`/u.exec(words) ?? /^npx pakshi (.+)$/mu.exec(words))?.[1]?.split(" ") ?? [];

it("brings back everything with the command that a rewind printed", async () => {
  const { sql, database, pakshi } = await openShop();
  const yesterday = new Date(Date.now() - 24 * 60 * minute);
  noteState(database, yesterday.getTime());
  const then = contentOf(sql);
  doBusiness(sql, 1);
  // Cloudflare notes the time of a state only every few minutes, and people go on booking.
  noteState(database, Date.now() - 2 * minute);
  doBusiness(sql, 2);
  const today = contentOf(sql);

  const rewound = await pakshi("rewind", yesterday.toISOString(), "--confirm", "shop");
  expect(rewound.code).toBe(0);
  expect(contentOf(sql)).toBe(then);
  const asked = await pakshi(...printed(rewound.answer));
  expect(asked.problem).toContain("Nothing was changed");
  expect(asked.code).toBe(1);
  expect(contentOf(sql)).toBe(then);
  const restored = await pakshi(...printed(asked.problem));
  expect(restored.code).toBe(0);
  expect(contentOf(sql)).toBe(today);
});
