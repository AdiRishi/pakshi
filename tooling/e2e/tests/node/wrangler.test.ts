import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { freePort } from "@repo/local";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv } from "./dev-server";

const wranglerFile = {
  name: "harbour",
  main: "src/worker.ts",
  compatibility_date: "2026-12-01",
  compatibility_flags: ["nodejs_compat"],
  services: [{ binding: "PAKSHI", service: "harbour-runtime", props: { door: "site" } }],
};
const worker = `
import { withPakshi } from "./pakshi.gen";
import { site } from "./site";

export default withPakshi({
  async fetch(request: Request) {
    if (new URL(request.url).pathname === "/own") return new Response("Our own");
    const [home, letters] = await Promise.all([
      site.data.home.get(),
      site.system.data.letters.all(),
    ]);
    return new Response([home.heading, ...letters.map(({ text }) => text)].join(", "));
  },
});
`;
const siteWith = (heading: string) => `
import { defineSite, field, form, records, single } from "pakshi";

export const site = defineSite({
  name: "Harbour",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    home: single({ path: "/", fields: { ${heading} } }),
    enquiries: form({ fields: { text: field.text() } }),
    letters: records({ fields: { text: field.text() } }),
  },
});
`;
const handler = (text: string) => `
import { site } from "../site";

site.on("form.submitted", {
  name: "Keep it",
  run: async ({ record }) => {
    await site.system.data.letters.create({ text: ${text} });
  },
});
`;

/** An app without Vite, which only has Wrangler. */
async function startApp(files: { readonly [path: string]: string }) {
  const app = await copySite("tooling/e2e/app/src/handlers", "tooling/e2e");
  const save = async (path: string, code: string) => {
    await mkdir(join(app, path, ".."), { recursive: true });
    await writeFile(join(app, path), code);
  };
  await Promise.all(Object.entries(files).map(([path, code]) => save(path, code)));
  const port = await freePort();
  let terminal = "";
  const program = join(app, "node_modules/@pakshi/cli/dist/index.js");
  const pakshi = spawn(process.execPath, [program, "dev", "--", "--port", String(port)], {
    cwd: app,
    env: siteEnv,
  });
  const ended = once(pakshi, "exit");
  const stop = async (signal: NodeJS.Signals = "SIGTERM") => {
    pakshi.kill(signal);
    await ended;
  };
  onTestFinished(() => stop());
  for (const output of [pakshi.stdout, pakshi.stderr])
    output.on("data", (text) => (terminal += text));
  const see = (text: string) => expect.poll(() => terminal, { timeout: 30_000 }).toContain(text);
  const address = `http://localhost:${port}`;
  /** Wrangler answers nobody while it loads the app again. */
  const read = (path: string) =>
    fetch(address + path).then(
      (answer) => answer.text(),
      () => "",
    );
  const send = (text: string) =>
    fetch(`${address}/pakshi/forms/enquiries`, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({ text, "pakshi.waited": "9000" }),
    });
  return { save, see, read, send, stop, address };
}

it("runs Pakshi beside an app that has only Wrangler", async () => {
  const files = {
    "package.json": JSON.stringify({ name: "harbour", type: "module" }),
    "wrangler.json": JSON.stringify(wranglerFile),
    "src/worker.ts": worker,
    "src/site.ts": siteWith('heading: field.text({ default: "Harbour" })'),
  };
  const { save, see, read, send, stop, address } = await startApp(files);
  await see("Studio:");
  await see("Ready on");
  expect(await read("/own")).toBe("Our own");
  expect(await read("/")).toBe("Harbour");

  await save("src/handlers/letters.ts", handler("record.text."));
  await see("letters.ts");
  await save("src/handlers/letters.ts", handler("record.text"));
  // Wrangler can serve the app before the Runtime knows the handler. Polling with POSTs can exhaust the form limit.
  await expect
    .poll(async () => (await fetch(`${address}/pakshi/release`)).json(), { timeout: 30_000 })
    .toEqual({ release: 2 });
  expect((await send("Ahoy")).status).toBe(200);
  await expect.poll(() => read("/")).toBe("Harbour, Ahoy");

  await save("src/site.ts", siteWith('heading: field.text({ default: "Welcome" })'));
  await expect.poll(() => read("/"), { timeout: 30_000 }).toContain("Welcome");

  // It would work with the records of the first one.
  const second = await startApp(files);
  await second.see("Another copy of this app runs");

  await stop("SIGINT");
  await expect.poll(() => read("/own")).toBe("");
}, 150_000);

it("says what an app has to add before it starts anything", async () => {
  const { see, read } = await startApp({
    "package.json": JSON.stringify({ name: "harbour", type: "module" }),
    "wrangler.json": JSON.stringify({ ...wranglerFile, services: [] }),
    "src/worker.ts": worker,
    "src/site.ts": siteWith("heading: field.text()"),
  });
  await see('"services": [{ "binding": "PAKSHI", "service": "harbour-runtime"');
  expect(await read("/own")).toBe("");
});

it("uses only the app session for a visitor and their private files, even when the session store fails", async () => {
  const { see, address } = await startApp({
    "package.json": JSON.stringify({ name: "harbour", type: "module" }),
    "wrangler.json": JSON.stringify(wranglerFile),
    "src/site.ts": `
import { defineSite, field, records } from "pakshi";
export const site = defineSite({
  name: "Harbour", timeZone: "Europe/London", languages: ["en"],
  accounts: {}, pages: { signIn: "/enter" },
  data: { notes: records({ owned: true, whenAccountDeleted: "delete", fields: { scan: field.file() } }) },
});
`,
    "src/worker.ts": `
import { withPakshi } from "./pakshi.gen";
import { site } from "./site";

export default withPakshi({
  async fetch(request: Request) {
    const person = await site.accounts.current();
    if (request.method === "POST") {
      const note = await site.data.notes.create({ scan: new File(["%PDF-1.4"], "notes.pdf", { type: "application/pdf" }) });
      return Response.json({ person, file: note.scan.url });
    }
    return Response.json(person);
  },
}, {
  visitor(request) {
    if (request.headers.get("Cookie") === "app=asha")
      return { id: "user_asha", name: "आशा", email: null, emailVerified: false };
    if (request.headers.get("Cookie") === "app=expired") throw new Error("Session store is unavailable");
    return null;
  },
});
`,
  });
  await see("Studio:");
  await see("Ready on");
  const headers = { Cookie: "app=asha" };
  const note = await fetch(address, { method: "POST", headers });
  expect(note.status).toBe(200);
  const { person, file }: { person: { id: string }; file: string } = JSON.parse(await note.text());
  expect(person).toMatchObject({ userId: "user_asha", name: "आशा" });
  const url = new URL(file, address);
  expect(await (await fetch(url, { headers })).text()).toBe("%PDF-1.4");
  const forged = {
    Cookie: `pakshi-session=${person.id}`,
    "Pakshi-User": encodeURIComponent(
      JSON.stringify({ id: "user_asha", email: null, emailVerified: false }),
    ),
  };
  expect(await (await fetch(address, { headers: forged })).json()).toBeNull();
  expect((await fetch(url, { headers: forged })).status).toBe(403);
  expect(await (await fetch(address, { headers: { Cookie: "app=expired" } })).json()).toBeNull();
  await see("Session store is unavailable");
}, 90_000);
