import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { type CallMessage, visitorCookieName } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { isObject } from "effect/Predicate";
import { expect, it } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";
import { workspace } from "./dev-server";

function coursesPage(cookie?: string) {
  const missing = new Set(["courses", "concerts", "forms.questions"]);
  if (cookie) missing.add("accounts.current");
  const late: string[] = [];
  const allAsked = Promise.withResolvers<void>();

  function hold(body: ArrayBuffer) {
    const { call, input }: CallMessage = JSON.parse(new TextDecoder().decode(body));
    const read = isObject(input) && typeof input.collection === "string" ? input.collection : call;
    if (missing.size === 0) late.push(read);
    if (missing.delete(read) && missing.size === 0) allAsked.resolve();
    return allAsked.promise;
  }

  async function open(address: string) {
    const visitor = cookie ? "Signed-in visitor" : "Guest";
    const headers = new Headers({ Accept: "text/html" });
    if (cookie) headers.set("Cookie", cookie);
    const signal = AbortSignal.timeout(10_000);
    try {
      const page = await fetch(new URL("/courses", address), { headers, signal });
      expect(page.status).toBe(200);
      await page.text();
    } catch (error) {
      if (!signal.aborted || !missing.size) throw error;
      throw new Error(
        `${visitor} did not request ${[...missing].join(", ")} before the first answer`,
      );
    } finally {
      allAsked.resolve();
    }
    expect([...missing], `${visitor} skipped these reads`).toEqual([]);
    expect(late, `${visitor} needed another round`).toEqual([]);
  }

  return { hold, open };
}

it("loads courses and staff questions in one round for guests and signed-in visitors", async () => {
  const css = await readFile(join(workspace, "examples/singing-school/src/styles.css"), "utf8");
  // Git ignores the copy of the site, so Tailwind would look for sources in all of node_modules.
  const styles = css.replace('"tailwindcss";', '"tailwindcss" source(none);\n@source ".";');
  const definition = await readFile(join(workspace, "examples/singing-school/src/site.ts"), "utf8");
  // A page renders with the questions that staff added to a form, so it asks for them as well.
  const withQuestions = definition
    .replace("field, records", "field, form, records")
    .replace(
      "  data: {\n",
      "  data: {\n    questions: form({ fields: { name: field.text() }, staffQuestions: true }),\n",
    );
  expect(withQuestions).toContain("staffQuestions");

  let page = coursesPage();
  const { address, runtime } = await openBuiltSite(
    await buildSite({ "src/styles.css": styles, "src/site.ts": withQuestions }, "singing-school"),
    (body) => page.hold(body),
  );
  await page.open(address);

  const staff = createStaffClient({ send: runtime.askAsStaff });
  const { id } = await staff.call("accounts.create", {
    person: { email: "anu@home.example" },
    invite: false,
  });
  const session = visitorCookieName("session", new URL(address));
  page = coursesPage(`${session}=${await runtime.signIn(id)}`);
  await page.open(address);
});
