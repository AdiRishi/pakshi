import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { visitorCookieName } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { expect, it } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";
import { workspace } from "./dev-server";

/** So long after the last question, all that a page can ask at once has been asked. */
const quiet = 400;

/** Holds back what a page asks at the same time, and lets it go together. Each time is one round. */
function holdBack() {
  let rounds = 0;
  let waiting: (() => void)[] = [];
  let timer: NodeJS.Timeout | undefined;
  const letGo = () => {
    rounds += 1;
    const together = waiting;
    waiting = [];
    for (const go of together) go();
  };
  return {
    letThrough: () =>
      new Promise<void>((go) => {
        waiting.push(go);
        clearTimeout(timer);
        timer = setTimeout(letGo, quiet);
      }),
    roundsOf: async (work: () => Promise<Response>) => {
      rounds = 0;
      const answer = await work();
      expect(answer.status).toBe(200);
      await answer.text();
      return rounds;
    },
  };
}

it("asks for a page in as few rounds as it needs, because each is a trip to the site's records", async () => {
  const { letThrough, roundsOf } = holdBack();
  const css = await readFile(join(workspace, "examples/singing-school/src/styles.css"), "utf8");
  // Git ignores the copy of the site, so Tailwind would look for sources in all of node_modules.
  const styles = css.replace('"tailwindcss";', '"tailwindcss" source(none);\n@source ".";');
  const { address, runtime } = await openBuiltSite(
    await buildSite({ "src/styles.css": styles }, "singing-school"),
    letThrough,
  );
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const { id } = await staff.call("accounts.create", {
    person: { email: "anu@home.example" },
    invite: false,
  });
  const session = visitorCookieName("session", new URL(address));
  const Cookie = `${session}=${await runtime.signIn(id)}`;
  const open = (path: string, headers: HeadersInit = {}) =>
    fetch(new URL(path, address), { headers });

  expect(await roundsOf(() => open("/courses"))).toBe(1);
  // Who it is, then the currency that staff have set for them, then the prices in it.
  expect(await roundsOf(() => open("/courses", { Cookie }))).toBe(3);
});
