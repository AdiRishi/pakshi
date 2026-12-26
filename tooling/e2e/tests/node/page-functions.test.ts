import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium, expect } from "@playwright/test";
import { it, onTestFinished } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";

const route = (path: string, code: string) => `
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { list, makeWish, mine, wish, wishes } from "../wishes";
export const Route = createFileRoute("${path}")({ ${code} });
`;
const files = {
  "src/site.ts": `
import { defineSite, field, records, single } from "pakshi";

export const site = defineSite({
  name: "Wishes",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@wishes.example" },
  accounts: { join: "anyone" },
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
    wishes: records({
      fields: { text: field.text(), photo: field.file({ optional: true }) },
      unique: ["text"],
    }),
  },
});
`,
  "src/wishes.ts": `
import { notFound } from "@tanstack/react-router";
import { action, field, go, query } from "pakshi";
import { site } from "./site";

/** Whatever stands beside the queries, none of it may reach a browser. */
const words = "only-on-the-server";
export const addOne = () => site.data.wishes.create({ text: words });
export interface Wish { readonly text: string }

export const wishes = query(() => site.data.wishes.all({ orderBy: { createdAt: "asc" } }));
export const wish = query({
  input: { text: field.text() },
  run: async ({ input }) => (await site.data.wishes.get(input)) ?? notFound(),
});
export const list = query({
  input: { year: field.number() },
  run: ({ input }) => new File([\`a wish in \${input.year}\`], "wishes é.csv", { type: "text/csv" }),
});
export const mine = query({ signedIn: true, run: ({ account }) => account.email });
export const makeWish = action({
  input: { text: field.text({ maxLength: 20 }), photo: field.file({ optional: true, maxMb: 1 }) },
  refusals: { rude: "Not with this word." },
  run: async ({ input, refuse }) => {
    if (input.text === "damn") return refuse("rude");
    if (input.text === "break") throw new Error(words);
    const { photo } = await site.data.wishes.create(input);
    return input.text === "Go" ? go("/thanks") : (photo?.name ?? null);
  },
});
`,
  "src/routes/index.tsx": route("/", "loader: () => wishes(), component: Home").concat(`
import type { Wish } from "../wishes";

function Home() {
  const all: readonly Wish[] = Route.useLoaderData();
  const [said, say] = useState("");
  async function send(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const photo = form.get("photo");
    const answer = await makeWish({
      text: String(form.get("text")),
      photo: photo instanceof File && photo.size ? photo : null,
    });
    say(answer.ok ? "Done " + answer.value : answer.code + ": " + (answer.fields["text"] ?? answer.message));
  }
  return (
    <form onSubmit={send}>
      <ul>{all.map(({ text }) => <li key={text}>{text}</li>)}</ul>
      <input name="text" aria-label="Wish" />
      <input name="photo" type="file" aria-label="Photo" />
      <button>Send</button>
      <button type="button" onClick={() => void list({ year: 2027 })}>Save the list</button>
      <button type="button" onClick={async () => say(await mine())}>Who am I?</button>
      <output>{said}</output>
    </form>
  );
}
`),
  "src/routes/thanks.tsx": route(
    "/thanks",
    "loader: () => wishes(), component: () => <p>{Route.useLoaderData().length} wishes. Thank you!</p>",
  ),
  "src/routes/wish.$text.tsx": route(
    "/wish/$text",
    "loader: ({ params }) => wish(params), component: () => <p>One wish</p>",
  ),
  "src/routes/mine.tsx": route("/mine", "loader: () => mine(), component: () => null"),
};

it("gives a page its queries and actions, and none of the code beside them", async () => {
  const site = await buildSite(files);
  const scripts = await Array.fromAsync(glob("**/*.js", { cwd: site.assets }), (file) =>
    readFile(join(site.assets, file), "utf8"),
  );
  expect(scripts.join("\n")).toContain("Thank you!");
  for (const hidden of ["only-on-the-server", "Not with this word.", "AsyncLocalStorage"])
    expect(scripts.join("\n")).not.toContain(hidden);

  const { address } = await openBuiltSite(site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(address, { waitUntil: "networkidle" });
  const said = page.locator("output");
  const send = async (text: string, photo?: { name: string; bytes: number }) => {
    await page.getByLabel("Wish").fill(text);
    if (photo)
      await page.getByLabel("Photo").setInputFiles({
        name: photo.name,
        mimeType: "image/jpeg",
        buffer: Buffer.alloc(photo.bytes, 1),
      });
    await page.getByRole("button", { name: "Send" }).click();
  };

  await send("");
  await expect(said).toHaveText("invalid: Please fill this in.");
  await send("damn");
  await expect(said).toHaveText("rude: Not with this word.");
  await send("break");
  await expect(said).toHaveText(/^failed: This didn't work\./u);
  await expect(said).not.toContainText("only-on-the-server");
  await send("A wheel", { name: "wheel.jpg", bytes: 2_000_000 });
  await expect(said).toHaveText("invalid: Please correct this and send it again.");
  await send("A wheel", { name: "wheel.jpg", bytes: 2000 });
  await expect(said).toHaveText("Done wheel.jpg");
  // The answer comes when the page shows what it changed.
  expect(await page.locator("li").allTextContents()).toEqual(["A wheel"]);

  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save the list" }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe("wishes é.csv");
  expect(await readFile(await saved.path(), "utf8")).toBe("a wish in 2027");

  await send("Go");
  await expect(page.getByText("2 wishes. Thank you!")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/thanks");

  expect((await page.goto(`${address}/wish/A%20wheel`))?.status()).toBe(200);
  expect((await page.goto(`${address}/wish/Another`))?.status()).toBe(404);
  await page.goto(address, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Who am I?" }).click();
  await page.waitForURL(`${address}/pakshi/sign-in?returnTo=%2F`);
  await page.goto(`${address}/mine`);
  expect(page.url()).toBe(`${address}/pakshi/sign-in?returnTo=%2Fmine`);
}, 60_000);

it("stops a build where a page would miss something, and says what to write", async () => {
  const build = (path: string, code: string) =>
    buildSite({ ...files, [path]: code }).then(
      () => "built",
      (error: { stderr?: string }) => error.stderr ?? "",
    );
  const [shared, inPage, wrapped] = await Promise.all([
    build(
      "src/routes/thanks.tsx",
      files["src/routes/thanks.tsx"]
        .replace("{ list,", "{ addOne, list,")
        .replace("Thank you", "{String(addOne)}"),
    ),
    build(
      "src/routes/thanks.tsx",
      `
import { createFileRoute } from "@tanstack/react-router";
import { query } from "pakshi";
export const now = query(() => 1);
export const Route = createFileRoute("/thanks")({ loader: () => now(), component: () => null });
`,
    ),
    build("src/wishes.ts", `${files["src/wishes.ts"]}\nconst later = [query(() => 1)];`),
  ]);
  expect(shared).toContain(
    'a page also needs "addOne" from it. Move "addOne" to another file, such as src/shared.ts',
  );
  expect(inPage).toContain(
    'a page also needs "Route" from it. Move "now" to a file of its own, such as src/queries.ts',
  );
  expect(wrapped).toContain("Write: export const name = query(...)");
}, 60_000);
