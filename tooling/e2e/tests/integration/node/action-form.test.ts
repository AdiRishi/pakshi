import { expect, type Page } from "@playwright/test";
import { visitorCookieName } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { it, type TestContext } from "vitest";

import { browserSite, submitSlowly } from "./browser-site";

const files = {
  "src/texts/en.json": JSON.stringify({ "browser.formMissing": "Reload to see the pottery form." }),
  "src/site.ts": `
import { defineSite, field, form, records, single } from "pakshi";

export const site = defineSite({
  name: "Hill Lane Pottery",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@hill-lane.example" },
  accounts: { join: "anyone" },
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
    pots: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { glaze: field.text(), kiln: field.text(), photo: field.image({ optional: true }) },
    }),
    questions: form({ fields: { name: field.text({ maxLength: 30 }) }, staffQuestions: true }),
    wishes: records({ fields: { text: field.text() } }),
  },
});
`,
  "src/pots.ts": `
import { action, field, go, query } from "pakshi";
import { site } from "./site";

export const myPots = query(async () =>
  (await site.accounts.current())
    ? (await site.data.pots.all()).map(({ id, glaze, kiln, photo }) => ({
        id,
        words: \`\${glaze} in \${kiln}\${photo ? " with a photo" : ""}\`,
      }))
    : [],
);
export const count = query({
  input: { times: field.number() },
  run: async ({ input }) => (await site.system.data.pots.count()) * input.times,
});
export const firePot = action({
  signedIn: true,
  input: {
    glaze: field.text({ maxLength: 10 }),
    size: field.select({ options: ["Small", "Large"], default: "Small" }),
    photo: field.image({ optional: true }),
    code: field.text({ optional: true, private: true }),
    kiln: field.text(),
  },
  refusals: { off: "The kiln is off.", sign_in: "Sign in, and your pot is fired." },
  run: async ({ input, refuse }) => {
    if (input.glaze === "Soot") return refuse("off");
    await site.data.pots.create({ glaze: input.glaze, kiln: input.kiln, photo: input.photo });
    if (input.glaze === "Go") return go("/");
  },
});
export const breakPot = action({
  signedIn: true,
  input: { id: field.text() },
  run: async ({ input }) => { await site.data.pots.delete(input.id); },
});
`,
  "src/wishes.ts": `
import { action, field, go, query } from "pakshi";
import { site } from "./site";

export const allWishes = query(async () =>
  (await site.system.data.wishes.all()).map(({ id, text }) => ({ id, text })),
);
export const makeWish = action({
  input: { text: field.text() },
  run: async ({ input }) => {
    await site.system.data.wishes.create(input);
    return go("/wishes");
  },
});
export const forgetWish = action({
  input: { id: field.text() },
  run: async ({ input }) => { await site.system.data.wishes.delete(input.id); },
});
`,
  "src/routes/__root.tsx": `
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { allWishes, forgetWish } from "../wishes";

export const Route = createRootRoute({ loader: () => allWishes(), component: Root });

function Root() {
  const wishes = Route.useLoaderData();
  return (
    <html lang="en">
      <head><HeadContent /></head>
      <body>
        {wishes.map(({ id, text }) => (
          <ActionForm key={id} action={forgetWish} values={{ id }}>
            {() => <button>Forget {text}</button>}
          </ActionForm>
        ))}
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
`,
  "src/routes/wish.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { makeWish } from "../wishes";

export const Route = createFileRoute("/wish")({ component: Wish });

function Wish() {
  return (
    <ActionForm action={makeWish}>
      {(form) => <><input {...form.field("text")} aria-label="Wish" /><button>Make it</button></>}
    </ActionForm>
  );
}
`,
  "src/routes/wishes.tsx": `
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/wishes")({ component: () => <h1>Your wishes</h1> });
`,
  "src/routes/pots.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { ActionForm, Form, useQuery } from "pakshi/react";
import { breakPot, count, firePot, myPots } from "../pots";

export const Route = createFileRoute("/pots")({ loader: () => myPots(), component: Pots });

function Pots() {
  const pots = Route.useLoaderData();
  const { data, error } = useQuery(count, { times: 2 });
  return (
    <main>
      <ul>
        {pots.map(({ id, words }) => (
          <li key={id}>
            <span>{words}</span>
            <ActionForm action={breakPot} values={{ id }} thanks="Broken">
              {(form) => <button disabled={form.pending}>Break it</button>}
            </ActionForm>
          </li>
        ))}
      </ul>
      <ActionForm action={breakPot} thanks="Removed">
        {(form) => <>
          <select name="id" aria-label="Pot">
            {pots.map(({ id, words }) => <option key={id} value={id}>{words}</option>)}
          </select>
          <button disabled={form.pending || !pots.length}>Remove selected</button>
        </>}
      </ActionForm>
      <output>{data}{error && " from before"}</output>
      {["Kiln 1", "Kiln 2"].map((kiln) => (
        <section key={kiln} aria-label={kiln}>
          <ActionForm action={firePot} values={{ kiln }} thanks="Fired" showThanks={(text) => <article>{text}</article>}>
            {(form) => (
              <>
                <input {...form.field("glaze")} aria-label="Glaze" />
                {form.errors.glaze && <em>{form.errors.glaze}</em>}
                <label><input {...form.option("size", "Small")} /> Small</label>
                <label><input {...form.option("size", "Large")} /> Large</label>
                <input {...form.field("photo")} aria-label="Photo" />
                <input {...form.field("code")} aria-label="Code" />
                <input name="password" type="password" aria-label="Password" />
                <button disabled={form.pending}>Fire it</button>
              </>
            )}
          </ActionForm>
        </section>
      ))}
      <Form to="questions" button={<button>Ask</button>} thanks="Asked">
        {(form) => <input {...form.field("name")} aria-label="Name" />}
      </Form>
    </main>
  );
}
`,
  "src/routes/later.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ActionForm } from "pakshi/react";
import { firePot } from "../pots";

export const Route = createFileRoute("/later")({ component: Later });

function Later() {
  const [isOpen, setIsOpen] = useState(false);
  if (!isOpen) return <button onClick={() => setIsOpen(true)}>Open</button>;
  return (
    <ActionForm action={firePot} values={{ kiln: "Kiln 3" }}>
      {(form) => <><input {...form.field("glaze")} aria-label="Glaze" /><button>Fire it</button></>}
    </ActionForm>
  );
}
`,
  "src/routes/index.tsx": `
import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({ component: () => <Link to="/pots">Pots</Link> });
`,
};
const photo = {
  name: "pot.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
};

const openSite = browserSite(files);

async function openPots(context: TestContext, options?: { readonly javaScriptEnabled?: boolean }) {
  const { address, runtime, page } = await openSite(context, options);
  const signIn = async (email: string, tab = page) => {
    await tab.getByLabel(/email/iu).fill(email);
    await tab.keyboard.press("Enter");
    await tab.getByLabel("Code", { exact: true }).waitFor();
    await runtime.settle();
    const [written = ""] =
      /^\d{4}\s\d{4}/u.exec((await runtime.emails()).at(-1)?.subject ?? "") ?? [];
    await tab.getByLabel("Code", { exact: true }).fill(written);
    await tab.keyboard.press("Enter");
    await tab.waitForURL(({ pathname }) => pathname === "/pots" || pathname === "/later");
  };
  return { page, address, signIn, second: page.getByRole("region", { name: "Kiln 2" }) };
}
type Part = ReturnType<Page["getByRole"]>;
async function send(form: Part, glaze: string) {
  await form.getByLabel("Glaze").fill(glaze);
  await form.getByLabel("Large").check();
  await form.getByRole("button", { name: "Fire it" }).click();
}
const pots = (page: Page) => page.locator("li span").allTextContents();
const sessionName = (page: Page) => visitorCookieName("session", new URL(page.url()));
const signOut = (page: Page) => page.context().clearCookies({ name: sessionName(page) });
/** The browser still has its cookie, and the session is over. */
async function endSession(page: Page) {
  const cookies = await page.context().cookies(page.url());
  const session = cookies.filter(({ name }) => name === sessionName(page));
  expect(session).toHaveLength(1);
  await page.context().addCookies(session.map((one) => ({ ...one, value: "over" })));
  await page.reload({ waitUntil: "networkidle" });
}
const storedInputs = async (page: Page) =>
  JSON.stringify(await page.context().storageState({ indexedDB: true }));

it("goes on in its own form with the photo and all that was typed, once somebody has signed in", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(address);
  // The browser makes this page itself, and still knows the rules of each input.
  await page.getByRole("link", { name: "Pots" }).click();
  await expect(second.getByLabel("Glaze")).toHaveAttribute("maxlength", "10");
  await expect(page.getByLabel("Name")).toHaveAttribute("maxlength", "30");

  await second.getByLabel("Photo").setInputFiles(photo);
  await send(second, "Celadon");
  const notice = page.getByRole("status");
  await expect(notice).toContainText("Sign in, and your pot is fired.");
  await expect(notice).toContainText("When you sign in, it is sent in your name.");
  await signIn("ana@home.example");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(second.getByRole("article")).toHaveText("Fired");
  expect(await pots(page)).toEqual(["Celadon in Kiln 2 with a photo"]);
  await expect(page.locator("output")).toHaveText("2");
  expect(page.url()).toBe(`${address}/pots`);
  await page.reload();
  expect(await pots(page)).toHaveLength(1);

  await second.getByLabel("Glaze").evaluate((input) => input.removeAttribute("maxlength"));
  await send(second, "Much too long");
  await expect(second.locator("em")).toHaveText("Use 10 characters at most. There are 13 now.");
  await expect(second.getByLabel("Glaze")).toBeFocused();
}, 60_000);

it("restores the photo and selections when a resumed submission is refused", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pakshi/sign-in?returnTo=/pots`);
  await signIn("ana@home.example");
  await endSession(page);
  await second.getByLabel("Photo").setInputFiles(photo);
  await send(second, "Soot");
  await signIn("ana@home.example");
  await expect(second.getByRole("alert")).toHaveText("The kiln is off.");
  await expect(second.getByLabel("Glaze")).toHaveValue("Soot");
  await expect(second.getByLabel("Large")).toBeChecked();
  const chosen = second.getByLabel("Photo");
  expect(await chosen.evaluate((input: HTMLInputElement) => input.files?.length)).toBe(1);
  expect(await pots(page)).toEqual([]);
}, 60_000);

it("refreshes changes from another tab after a refusal and follows a later redirect", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pakshi/sign-in?returnTo=/pots`);
  await signIn("ana@home.example");
  await expect(page.locator("output")).toHaveText("0");
  const other = await page.context().newPage();
  await other.goto(`${address}/pots`, { waitUntil: "networkidle" });
  await send(other.getByRole("region", { name: "Kiln 1" }), "Ash");
  await expect(other.getByRole("article")).toBeVisible();
  await send(second, "Soot");
  await expect(second.getByRole("alert")).toHaveText("The kiln is off.");
  await expect(page.locator("li span")).toHaveText(["Ash in Kiln 1"]);
  await send(second, "Go");
  await page.waitForURL(`${address}/`);
}, 60_000);

it("finishes a submission when refreshing the choices removes the selected option", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pakshi/sign-in?returnTo=/pots`);
  await signIn("ana@home.example");
  await expect(page.locator("output")).toHaveText("0");
  await send(second, "Ash");
  await expect(second.getByRole("article")).toBeVisible();
  await send(page.getByRole("region", { name: "Kiln 1" }), "Cobalt");
  await expect(page.getByLabel("Pot", { exact: true }).locator("option")).toHaveCount(2);
  const remove = page.getByRole("button", { name: "Remove selected" });
  await remove.click();
  await expect(page.getByText("Removed", { exact: true })).toBeVisible();
  await expect(page.locator("li")).toHaveCount(1);
  await expect(remove).toHaveCount(0);
}, 60_000);

it("thanks the visitor and keeps a photo chosen while the first pot was firing", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pots`, { waitUntil: "networkidle" });
  await send(second, "Soot");
  await signIn("ana@home.example");
  await expect(second.getByRole("alert")).toHaveText("The kiln is off.");
  const fire = second.getByRole("button", { name: "Fire it" });
  const glaze = second.getByLabel("Glaze");
  await glaze.fill("Ash");
  const reply = await submitSlowly(fire);
  await second.getByLabel("Photo").setInputFiles(photo);
  await glaze.focus();
  await reply();

  await expect(second.getByRole("article")).toHaveText("Fired");
  await expect.poll(() => pots(page)).toEqual(["Ash in Kiln 2"]);
  await expect(glaze).toBeFocused();
  await expect(second.getByLabel("Large")).toBeChecked();
  await expect(second.getByLabel("Photo")).toHaveValue(/pot\.png$/u);
  await glaze.fill("Cobalt");
  const next = await submitSlowly(fire);
  await second.getByLabel("Small").check();
  await second.getByLabel("Large").check();
  await next();
  await expect(second.getByRole("article")).toHaveText("Fired");
  await expect(fire).toHaveCount(0);
  await expect
    .poll(async () => (await pots(page)).sort())
    .toEqual(["Ash in Kiln 2", "Cobalt in Kiln 2 with a photo"]);
}, 60_000);

it("shows a refusal without taking focus from a correction made while waiting", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pakshi/sign-in?returnTo=/pots`);
  await signIn("ana@home.example");
  await expect(page.locator("output")).toHaveText("0");
  const fire = second.getByRole("button", { name: "Fire it" });
  const glaze = second.getByLabel("Glaze");
  await glaze.fill("Soot");
  const reply = await submitSlowly(fire);
  await glaze.fill("Ash");
  await reply();

  await expect(second.getByRole("alert")).toHaveText("The kiln is off.");
  await expect(glaze).toBeFocused();
  await fire.click();
  await expect(second.getByRole("article")).toHaveText("Fired");
  expect(await pots(page)).toEqual(["Ash in Kiln 2"]);
}, 60_000);

it("lets a guest sign in without leaving a private draft or a photo behind", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pots?term=summer`);
  const link = second.getByRole("link", { name: /sign in/iu });
  await expect(link).toHaveAttribute("target", "_blank");
  await second.getByLabel("Photo").setInputFiles(photo);
  await second.getByLabel("Code").fill("a secret");
  await send(second, "Soot");
  await expect(second.getByRole("alert")).toBeVisible();
  const stored = await storedInputs(page);
  expect(stored).not.toContain("a secret");
  expect(stored).not.toContain("pot.png");

  const opened = page.waitForEvent("popup");
  await link.click();
  const tab = await opened;
  await tab.waitForURL(/sign-in/u);
  expect(new URL(tab.url()).searchParams.get("returnTo")).toBe("/pots?term=summer");
  await signIn("ana@home.example", tab);
  expect(await pots(tab)).toEqual([]);
  await tab.close();

  await expect(second.getByLabel("Code")).toHaveValue("a secret");
  await expect(second.getByLabel("Large")).toBeChecked();
  await second.getByRole("button", { name: "Fire it" }).click();
  await expect(second.getByRole("alert")).toHaveText("The kiln is off.");
  await expect(link).toHaveCount(0);
  await send(second, "Celadon");
  await expect(second.getByRole("article")).toBeVisible();
  expect(await pots(page)).toEqual(["Celadon in Kiln 2 with a photo"]);
}, 60_000);

it("checks whether a guest still needs to sign in when returning to a form", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(address);
  const potsLink = page.getByRole("link", { name: "Pots" });
  await potsLink.click();
  const link = second.getByRole("link", { name: /sign in/iu });
  const opened = page.waitForEvent("popup");
  await link.click();
  const tab = await opened;
  await signIn("ana@home.example", tab);
  await tab.close();

  await page.goBack();
  await potsLink.click();
  await expect(second.getByLabel("Glaze")).toBeVisible();
  await expect(link).toHaveCount(0);
}, 60_000);

it("shows the latest staff questions when a visitor returns to the form", async (context) => {
  const { page, address, runtime } = await openSite(context);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const ask = (label: string, revision: string | null) =>
    staff.call("records.save_questions", {
      collection: "questions",
      questions: [{ id: "student", field: { kind: "text", label } }],
      revision,
    });
  const { revision } = await ask("Child name", null);
  await page.goto(address, { waitUntil: "networkidle" });
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  const link = page.getByRole("link", { name: "Pots" });
  await link.click();
  await page.getByLabel("Child name").fill("Rowan");

  await page.goBack();
  await expect(link).toBeVisible();
  await ask("Parent name", revision);
  await link.click();
  const parent = page.getByLabel("Parent name");
  await expect(parent).toHaveValue("");
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  await parent.fill("Blair");
  await page.getByLabel("Name", { exact: true }).fill("Asha");
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.getByText("Asked", { exact: true })).toBeVisible();
});

it("disables autocomplete only for questions staff can change", async (context) => {
  const { page, address, runtime } = await openSite(context);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  await staff.call("records.save_questions", {
    collection: "questions",
    revision: null,
    questions: [
      { id: "name", field: { kind: "text", label: "Child name" } },
      { id: "notes", field: { kind: "text", label: "Notes", multiline: true } },
      { id: "age", field: { kind: "number", label: "Age" } },
      { id: "day", field: { kind: "date", label: "Day" } },
      { id: "consent", field: { kind: "boolean", label: "Consent" } },
      { id: "room", field: { kind: "select", label: "Room", options: ["Hall", "Attic"] } },
      {
        id: "clay",
        field: { kind: "select", label: "Clay", options: ["Red", "White"], many: true },
      },
    ],
  });
  await page.goto(`${address}/pots`);
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Ask" }) });
  await expect(form).not.toHaveAttribute("autocomplete", "off");
  await expect(form.getByLabel("Name", { exact: true })).not.toHaveAttribute("autocomplete", "off");
  for (const label of ["Child name", "Notes", "Age", "Day", "Consent", "Room", "Red", "White"])
    await expect(form.getByLabel(label)).toHaveAttribute("autocomplete", "off");
});

it("keeps the selected photo on the page when the browser runs out of storage", async (context) => {
  const { page, address, second } = await openPots(context);
  await page.goto(`${address}/pots`);
  const browser = await page.context().newCDPSession(page);
  await browser.send("Storage.overrideQuotaForOrigin", { origin: address, quotaSize: 128 * 1024 });
  await expect(page.locator("output")).toHaveText("0");
  const chosen = second.getByLabel("Photo");
  await chosen.setInputFiles({ ...photo, buffer: Buffer.alloc(1024 * 1024) });
  await send(second, "Celadon");

  await expect(second.getByRole("alert")).toContainText(/sign in/iu);
  await expect(chosen).toHaveValue(/pot\.png$/u);
  await expect(second.getByLabel("Glaze")).toHaveValue("Celadon");
}, 60_000);

it("sends nothing by itself for the next person at the same computer", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pakshi/sign-in?returnTo=/pots`);
  await signIn("ana@home.example");
  await endSession(page);
  const fillIn = async () => {
    await second.getByLabel("Photo").setInputFiles(photo);
    await second.getByLabel("Password").fill("a password");
    await send(second, "Celadon");
    await page.waitForURL(/sign-in/u);
  };
  const looksFirst = async () => {
    await expect(second.getByRole("alert")).toHaveText(
      "You are signed in now. Look at this again, and send it.",
    );
    await expect(second.getByRole("link")).toHaveCount(0);
    await expect(second.getByLabel("Glaze")).toHaveValue("Celadon");
    const chosen = second.getByLabel("Photo");
    expect(await chosen.evaluate((input: HTMLInputElement) => input.files?.length)).toBe(0);
    expect(await pots(page)).toEqual([]);
  };

  await fillIn();
  await signIn("bo@home.example");
  await looksFirst();
  const draft = /Celadon|Kiln 2|"glaze"|"photo"|"Large"|a password/u;
  expect(await storedInputs(page)).not.toMatch(draft);

  // Now Bo had signed in here last, and a guest fills it in.
  await signOut(page);
  await page.reload({ waitUntil: "networkidle" });
  await fillIn();
  await expect(page.getByRole("status")).toContainText(
    "Once you have signed in, you can look at it",
  );
  await signIn("bo@home.example");
  await looksFirst();

  await signOut(page);
  await page.reload({ waitUntil: "networkidle" });
  await fillIn();
  const kept = await storedInputs(page);
  expect(kept).toContain("Celadon");
  expect(kept).toContain("glaze");
  expect(kept).not.toContain("a password");
  expect(kept).not.toContain('"password"');
  expect(kept).not.toContain('"code"');
  await page.getByRole("link", { name: "This wasn't me. Delete it." }).click();
  await expect(second.getByLabel("Glaze")).toHaveValue("");
  await expect.poll(() => storedInputs(page)).not.toMatch(draft);
}, 60_000);

it("only fills in a form that opens later, and leaves the sending to the visitor", async (context) => {
  const { page, address, signIn } = await openPots(context);
  await page.goto(`${address}/later`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Open" }).click();
  await page.getByLabel("Glaze").fill("Celadon");
  await page.getByRole("button", { name: "Fire it" }).click();
  await signIn("ana@home.example");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "You are signed in now. Look at this again, and send it.",
  );
  await expect(page.getByLabel("Glaze")).toHaveValue("Celadon");
  await page.goto(`${address}/pots`);
  expect(await pots(page)).toEqual([]);
}, 60_000);

it("keeps what a query has shown, whichever answer comes last and also when one is lost", async (context) => {
  const { page, address, signIn, second } = await openPots(context);
  await page.goto(`${address}/pakshi/sign-in?returnTo=/pots`);
  await signIn("ana@home.example");
  const shown = page.locator("output");
  await expect(shown).toHaveText("0");
  const first = page.getByRole("region", { name: "Kiln 1" });

  let isSlow = true;
  const { promise: isLate, resolve: letGo } = Promise.withResolvers<void>();
  await page.route(/_serverFn.*times/u, async (route) => {
    const response = await route.fetch();
    if (isSlow) {
      isSlow = false;
      await isLate;
    }
    await route.fulfill({ response });
  });
  const isRead = page.waitForRequest(/_serverFn.*times/u);
  await send(first, "Celadon");
  await isRead;
  await send(second, "Cobalt");
  await expect(shown).toHaveText("4");
  letGo();
  await expect(first.getByRole("article")).toBeVisible();
  await expect(shown).toHaveText("4");

  await page.unrouteAll();
  await page.route(/_serverFn.*times/u, (route) => route.abort());
  await page.getByRole("button", { name: "Break it" }).first().click();
  await expect(shown).toHaveText("4 from before");
  await expect(page.locator("li")).toHaveCount(1);
}, 60_000);

it("works without JavaScript, and says what came of it once and in the right place", async (context) => {
  const { page, address, signIn, second } = await openPots(context, { javaScriptEnabled: false });
  await page.goto(`${address}/pots?term=summer`);
  await second.getByRole("link", { name: /sign in/iu }).click();
  await signIn("ana@home.example");
  await expect(second.locator("form:target")).toBeVisible();
  expect(new URL(page.url()).search).toBe("?term=summer");
  await expect(second.getByRole("link")).toHaveCount(0);

  await second.getByLabel("Code").fill("a secret");
  await send(second, "Soot");
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(second.getByRole("alert")).toHaveText("The kiln is off.");
  await expect(second.getByLabel("Glaze")).toHaveValue("Soot");
  await expect(second.getByLabel("Large")).toBeChecked();
  expect(await page.content()).not.toContain("a secret");

  for (const glaze of ["Celadon", "Cobalt", "Copper"]) {
    await page.goto(`${address}/pots`);
    await send(second, glaze);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(second.getByRole("article")).toHaveText("Fired");
  }
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(await pots(page)).toHaveLength(3);

  // The row is gone, and none of those that moved up says that it is broken.
  await page.getByRole("button", { name: "Break it" }).first().click();
  expect(await pots(page)).toHaveLength(2);
  await expect(page.getByText("Broken")).toHaveCount(0);
  await send(second, "Go");
  expect(page.url()).toBe(`${address}/`);
}, 60_000);

it("returns a native submission to its page without promising to send it after sign-in", async (context) => {
  const { page, address, signIn, second } = await openPots(context, { javaScriptEnabled: false });
  await page.goto(`${address}/pots?term=summer&pakshi-go-on=old`);
  await second.getByLabel("Code").fill("a secret");
  await send(second, "Celadon");
  expect(new URL(page.url()).searchParams.get("returnTo")).toBe("/pots?term=summer");
  await expect(page.getByRole("status")).toHaveCount(0);
  await signIn("ana@home.example");
  expect(await pots(page)).toEqual([]);
  await expect(second.getByLabel("Code")).toHaveValue("");
}, 60_000);

it("refuses a form that another website sends", async (context) => {
  const { page, address } = await openPots(context, { javaScriptEnabled: false });
  await page.goto(`${address}/pots`);
  const target = await page.locator("form").first().getAttribute("action");
  const sent = async (Origin: string, path = target ?? "") => {
    const init = { method: "POST", headers: { Origin }, body: new FormData() };
    return (await fetch(address + path, init)).status;
  };
  expect(await sent(address)).toBe(422);
  expect(await sent("https://evil.example")).toBe(403);
  const elsewhere = `/pots?pakshi-action=${encodeURIComponent("https://evil.example/_serverFn/1")}`;
  // No action runs then, and the browser gets the page.
  expect(await sent("https://evil.example", elsewhere)).toBe(200);
}, 60_000);

it("goes to the next page while a form that is new there still asks for its rules", async (context) => {
  const { page, address } = await openPots(context);
  await page.goto(`${address}/wish`, { waitUntil: "networkidle" });
  await page.getByLabel("Wish").fill("A blue bowl");
  await page.getByRole("button", { name: "Make it" }).click();
  await expect(page.getByRole("heading")).toHaveText("Your wishes");
  await expect(page.getByRole("button")).toHaveText("Forget A blue bowl");
}, 60_000);

it("takes what a guest writes at once, and nothing from a program that skips the page", async (context) => {
  const { page, address } = await openPots(context);
  await page.goto(`${address}/wish`);
  const target = await page.locator("form").getAttribute("action");
  const wish = new FormData();
  wish.set("text", "Buy pills");
  const headers = { Origin: address };
  const answer = await fetch(address + target, { method: "POST", headers, body: wish });
  expect(answer.status).toBe(422);
  expect(await answer.text()).toMatch(/very quick.*send it again/u);

  await page.reload();
  await expect(page.getByRole("button", { name: "Forget Buy pills" })).toHaveCount(0);
  await page.getByLabel("Wish").fill("A blue bowl");
  await page.getByRole("button", { name: "Make it" }).click();
  await expect(page.getByRole("button")).toHaveText("Forget A blue bowl");
}, 60_000);

it("lets a visitor use a new form after the first request for its rules fails", async (context) => {
  const { page, address } = await openPots(context);
  await page.goto(`${address}/wish`, { waitUntil: "networkidle" });
  let interrupted = false;
  await page.route("**/_serverFn/**", (route) => {
    if (interrupted || !route.request().postData()?.includes("pakshi.describe"))
      return route.continue();
    interrupted = true;
    return route.abort();
  });
  await page.getByLabel("Wish").fill("A blue bowl");
  await page.getByRole("button", { name: "Make it" }).click();
  await expect(page.getByRole("heading")).toHaveText("Your wishes");
  const forget = page.getByRole("button", { name: "Forget A blue bowl" });
  await expect(forget).toBeVisible();
  expect(interrupted).toBe(true);
  await forget.click();
  await expect(forget).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading")).toHaveText("Your wishes");
  await expect(forget).toHaveCount(0);
}, 60_000);

it("keeps the page and explains how to recover when the form rules stay unavailable", async (context) => {
  const { page, address } = await openPots(context);
  await page.goto(`${address}/wish`, { waitUntil: "networkidle" });
  let asked = 0;
  await page.route("**/_serverFn/**", async (route) => {
    const isAsking = route.request().postData()?.includes("pakshi.describe") === true;
    if (!isAsking) return route.continue();
    asked += 1;
    return route.abort();
  });
  await page.getByLabel("Wish").fill("A blue bowl");
  await page.getByRole("button", { name: "Make it" }).click();
  await expect(page.getByRole("alert")).toHaveText("Reload to see the pottery form.", {
    timeout: 15_000,
  });
  await expect(page.getByRole("heading")).toHaveText("Your wishes");
  expect(asked).toBeLessThan(10);
}, 60_000);
