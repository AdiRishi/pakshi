import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { type Browser, chromium, expect } from "@playwright/test";
import { aroundAll, describe, it, onTestFinished } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";

const route = (path: string, code: string) => `
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { list, makeWish, mine, vote, wish, wishes } from "../wishes";
export const Route = createFileRoute("${path}")({ ${code} });
`;
const files = {
  "src/texts/en.json": JSON.stringify({
    "browser.broke": "Check your wishes before sending this one again.",
    "browser.pageFailed": "Please tell the Wishes team about error {id}.",
  }),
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
export const addOne = () => site.system.data.wishes.create({ text: words });
export interface Wish { readonly text: string }

export const wishes = query(() => site.system.data.wishes.all({ orderBy: { createdAt: "asc" } }));
export const wish = query({
  input: { text: field.text() },
  run: async ({ input }) => (await site.system.data.wishes.get(input)) ?? notFound(),
});
export const list = query({
  input: { year: field.number() },
  run: ({ input }) => new File([\`a wish in \${input.year}\`], "wishes é.csv", { type: "text/csv" }),
});
export const broken = query(() => {
  throw new Error("The bank said " + words);
});
export const vote = action({ limit: { times: 2, per: "hour" }, run: () => "Counted" });
/** What breaks after the rest has been sent could still tell its secret. */
export const unfinished = query(() => ({
  now: 1,
  later: new Promise((_, reject) => { setTimeout(() => reject(new Error("The bank said " + words)), 50); }),
}));
/** No page uses this one, only code of the server. */
export const count = action({ limit: { times: 9, per: "hour" }, run: () => "Counted by the server" });
export const mine = query({ signedIn: true, run: ({ account }) => account.email });
export const makeWish = action({
  input: { text: field.text({ maxLength: 20 }), photo: field.file({ optional: true, maxMb: 1 }) },
  refusals: { rude: "Not with this word." },
  run: async ({ input, refuse }) => {
    if (input.text === "damn") return refuse("rude");
    if (input.text === "break") throw new Error(words);
    const { photo } = await site.system.data.wishes.create(input);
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
    if (!answer.ok) say(answer.code + ": " + (answer.fields["text"] ?? answer.message));
    else if (answer.go === null) say("Done " + answer.value);
  }
  return (
    <form onSubmit={send}>
      <ul>{all.map(({ text }) => <li key={text}>{text}</li>)}</ul>
      <input name="text" aria-label="Wish" />
      <input name="photo" type="file" aria-label="Photo" />
      <button>Send</button>
      <button type="button" onClick={() => void list({ year: 2027 })}>Save the list</button>
      <button type="button" onClick={async () => say(await mine())}>Who am I?</button>
      <button
        type="button"
        onClick={async () => { const answer = await vote(); say(answer.ok ? answer.value + said : answer.code); }}
      >
        Vote
      </button>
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
  "src/routes/broken.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { broken } from "../wishes";
export const Route = createFileRoute("/broken")({ loader: () => broken(), component: () => null });
`,
  "src/routes/unfinished.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { unfinished } from "../wishes";
export const Route = createFileRoute("/unfinished")({ loader: () => unfinished(), component: () => null });
`,
  "src/routes/count.ts": `
import { createFileRoute } from "@tanstack/react-router";
import { count } from "../wishes";
export const Route = createFileRoute("/count")({
  server: { handlers: { GET: async () => Response.json(await count()) } },
});
`,
  "src/routes/mine.tsx": route("/mine", "loader: () => mine(), component: () => null"),
};

describe("page functions in a production build", () => {
  let site: Awaited<ReturnType<typeof buildSite>>;
  let browser: Browser;
  aroundAll(async (run) => {
    await using cleanup = new AsyncDisposableStack();
    site = await buildSite(
      {
        ...files,
        "vite.config.ts": `
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { defineConfig } from "vite";

const start = tanstackStart({
  serverFns: { generateFunctionId: ({ functionName }) => functionName.split("_")[0] },
});
export default defineConfig({ plugins: [pakshi(), start, react()] });
`,
      },
      "starter",
      (release) => cleanup.defer(release),
    );
    browser = await chromium.launch();
    cleanup.defer(() => browser.close());
    await run();
  }, 60_000);

  it("omits server code and refusal text from browser scripts", async () => {
    const scripts = await Array.fromAsync(glob("**/*.js", { cwd: site.assets }), (file) =>
      readFile(join(site.assets, file), "utf8"),
    );
    expect(scripts.join("\n")).toContain("Thank you!");
    for (const hidden of ["only-on-the-server", "Not with this word.", "AsyncLocalStorage"])
      expect(scripts.join("\n")).not.toContain(hidden);
  });

  it("exposes only functions used by pages and hides server errors", async () => {
    const { address } = await openBuiltSite(site);
    const ask = (name: string) =>
      fetch(`${address}/_serverFn/${name}`, { headers: { "Sec-Fetch-Site": "same-origin" } });
    expect((await ask("wishes")).status).toBe(200);
    // No page uses it, so nobody can call it, however they found its address.
    expect((await ask("count")).status).toBe(404);
    expect(await (await fetch(`${address}/count`)).json()).toMatchObject({
      value: "Counted by the server",
    });
    const failed = await Promise.all([
      fetch(`${address}/broken`),
      ask("broken"),
      fetch(`${address}/unfinished`),
      ask("unfinished"),
    ]);
    for (const answer of failed) {
      const text = await answer.text();
      expect(text).toContain("Please tell the Wishes team about error");
      expect(text).not.toContain("The bank said");
    }
  });

  async function openPage() {
    const { address } = await openBuiltSite(site);
    const page = await browser.newPage();
    onTestFinished(() => page.close());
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

    return { address, page, said, send };
  }

  it("shows local and server refusals without leaking the exception", async () => {
    const { page, said, send } = await openPage();
    await page.context().setOffline(true);
    await send("A wheel");
    await expect(said).toHaveText("failed: Check your wishes before sending this one again.");
    await page.context().setOffline(false);
    await send("");
    await expect(said).toHaveText("invalid: Please fill this in.");
    await send("damn");
    await expect(said).toHaveText("rude: Not with this word.");
    await send("break");
    await expect(said).toHaveText(/^failed: This didn't work\./u);
    await expect(said).not.toContainText("only-on-the-server");
  });

  it("uploads a smaller photo after refusal and refreshes the list before redirecting", async () => {
    const { page, address, said, send } = await openPage();
    await send("A wheel", { name: "wheel.jpg", bytes: 2_000_000 });
    await expect(said).toHaveText("invalid: Please correct this and send it again.");
    await send("A wheel", { name: "wheel.jpg", bytes: 2000 });
    await expect(said).toHaveText("Done wheel.jpg");
    // The answer comes when the page shows what it changed.
    expect(await page.locator("li").allTextContents()).toEqual(["A wheel"]);

    await send("Go");
    await expect(page.getByText("2 wishes. Thank you!")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/thanks");

    expect((await page.goto(`${address}/wish/A%20wheel`))?.status()).toBe(200);
    expect((await page.goto(`${address}/wish/Another`))?.status()).toBe(404);
  });

  it("counts repeated votes by the same guest", async () => {
    const { page, said } = await openPage();
    const vote = page.getByRole("button", { name: "Vote" });
    await vote.click();
    await expect(said).toHaveText(/^Counted/u);
    await vote.click();
    await expect(said).toHaveText(/^CountedCounted/u);
    await vote.click();
    await expect(said).toHaveText("too_many");
  });

  it("downloads the list with its filename and contents", async () => {
    const { page } = await openPage();
    const saving = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save the list" }).click();
    const saved = await saving;
    expect(saved.suggestedFilename()).toBe("wishes é.csv");
    expect(await readFile(await saved.path(), "utf8")).toBe("a wish in 2027");
  });

  it("preserves the return address when a query requires sign-in", async () => {
    const { address, page } = await openPage();
    await page.getByRole("button", { name: "Who am I?" }).click();
    await page.waitForURL(`${address}/pakshi/sign-in?returnTo=%2F`);
    await page.goto(`${address}/mine`);
    expect(page.url()).toBe(`${address}/pakshi/sign-in?returnTo=%2Fmine`);
  });
});

/** A page that uses the file of queries in this way. */
const pageWith = (code: string, component = "() => null") => ({
  "src/routes/thanks.tsx": `
import { createFileRoute } from "@tanstack/react-router";
${code}
export const Route = createFileRoute("/thanks")({ component: ${component} });
`,
});
const startsWorker = pageWith(
  "",
  `() => <button onClick={() => { new Worker(new URL("../sums.ts", import.meta.url), { type: "module" }); }}>Go</button>`,
);
const wishesTs = files["src/wishes.ts"];
const moveIt = 'also needs "addOne" from it. Move "addOne" to another file, such as src/shared.ts';
const writeIt = "Write: export const name = query(...)";
it.each([
  [
    "a function beside the queries",
    pageWith(`import { addOne } from "../wishes";`, "() => String(addOne)"),
    moveIt,
  ],
  [
    "all of the file",
    pageWith(`import * as all from "../wishes";`, "() => String(all.addOne)"),
    moveIt,
  ],
  [
    "the file later",
    pageWith("", `() => { void import("../wishes").then(({ addOne }) => addOne()); return null; }`),
    moveIt,
  ],
  [
    "a query in the file of a page",
    pageWith(
      `import { query } from "pakshi";\nexport const now = query(() => 1);`,
      "() => String(now)",
    ),
    'also needs "Route" from it. Move "now" to a file of its own, such as src/queries.ts',
  ],
  [
    "a query without a name",
    { "src/wishes.ts": `${wishesTs}\nconst later = [query(() => 1)];` },
    writeIt,
  ],
  [
    "a query in a web worker",
    {
      ...startsWorker,
      "src/sums.ts": `import { wishes } from "./wishes";\nonmessage = async () => postMessage(await wishes());`,
    },
    "A web worker takes src/wishes.ts to the browser",
  ],
  [
    "the text of the queries",
    pageWith(`import text from "../wishes.ts?raw";`, "() => text"),
    "take the text of src/wishes.ts to the browser",
  ],
  [
    "the text of the site, among others",
    pageWith(
      `const texts = import.meta.glob("../*.ts", { query: "?raw", import: "default", eager: true });`,
      "() => String(Object.values(texts))",
    ),
    "take the text of src/",
  ],
  [
    "the address of the site",
    pageWith("", `() => new URL("../site.ts", import.meta.url).href`),
    "take the text of src/site.ts to the browser",
  ],
  [
    "the text of the site in a web worker",
    { ...startsWorker, "src/sums.ts": `import text from "./site.ts?raw";\npostMessage(text);` },
    "take the text of src/site.ts to the browser",
  ],
  [
    "the site in a web worker",
    {
      ...startsWorker,
      "src/sums.ts": `import { site } from "./site";\npostMessage(site.today());`,
    },
    'uses "./site", which only works on the server',
  ],
])("stops the build for %s, and says what to write", async (_, changed, sentence) => {
  const build = buildSite({ ...files, ...changed });
  await expect(build).rejects.toMatchObject({ stderr: expect.stringContaining(sentence) });
});

it("builds what only looks like a mistake", async () => {
  const more = `
import { query as read } from "pakshi";
const same = <T>(value: T) => value;
const upper = (query: (text: string) => string) => query("a");
export const query = read(() => same(upper((text) => text)));
`;
  const build = buildSite({
    ...files,
    "src/more.ts": more,
    ...pageWith(`import { query } from "../more";`, "() => String(query)"),
  });
  await expect(build).resolves.toBeDefined();
});
