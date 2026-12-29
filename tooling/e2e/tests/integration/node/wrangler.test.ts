import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { freePort } from "@repo/local";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv, workerName, wranglerConfig } from "../../node/dev-server";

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

it("checks the definition and generated wrapper when the owner runs the build outside Wrangler", async () => {
  const app = await copySite("tooling/e2e/app/src/handlers", "tooling/e2e");
  const name = "harbour";
  const save = (path: string, code: string) => writeFile(join(app, path), code);
  await save("package.json", JSON.stringify({ type: "module", dependencies: { pakshi: "0.0.0" } }));
  await save("wrangler.json", JSON.stringify(wranglerConfig(name)));
  await save("pakshi.json", JSON.stringify({ name, ownTool: true }));
  await save(".gitignore", ".pakshi/");
  await mkdir(join(app, "src/handlers"), { recursive: true });
  await save("src/site.ts", siteWith("heading: field.text()"));
  await save("src/worker.ts", worker);
  const command = (...args: string[]) =>
    promisify(execFile)(process.execPath, ["node_modules/@pakshi/cli/dist/index.js", ...args], {
      cwd: app,
      env: siteEnv,
    });
  await command("generate");
  await save("src/handlers/messages.ts", handler("record.text"));
  await expect(command("check")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("pakshi generate"),
  });
  await command("generate");
  expect((await command("check")).stdout).toContain("pakshi generate");
  await save("vite.config.ts", 'export default { base: "/player/" };');
  await save(
    "wrangler.json",
    JSON.stringify({ ...wranglerConfig(name), build: { command: "npx pakshi generate" } }),
  );
  expect(JSON.parse((await command("check", "--json")).stdout)).toMatchObject({
    mode: "wrangler",
    problems: [],
  });
  await save("src/site.ts", "export const site = {};");
  await expect(command("check")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("src/site.ts"),
  });
});

/** An app without Vite, which only has Wrangler. */
async function startApp(files: { readonly [path: string]: string }, copyOf?: string) {
  const app = await copySite("tooling/e2e/app/src/handlers", "tooling/e2e");
  const name = workerName(copyOf ?? app, "harbour");
  const project = {
    "package.json": JSON.stringify({ name: "harbour", type: "module" }),
    "wrangler.json": JSON.stringify(wranglerConfig(name)),
    ...files,
  };
  const save = async (path: string, code: string) => {
    await mkdir(join(app, path, ".."), { recursive: true });
    await writeFile(join(app, path), code);
  };
  await Promise.all(Object.entries(project).map(([path, code]) => save(path, code)));
  const port = await freePort();
  let terminal = "";
  const program = join(app, "node_modules/@pakshi/cli/dist/index.js");
  const args = [program, "dev", "--", "--port", String(port), "--inspector-port", "0"];
  const pakshi = spawn(process.execPath, args, {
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
  const printed = () => terminal;
  const see = (text: string) => expect.poll(printed, { timeout: 30_000 }).toContain(text);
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
  return { app, save, see, printed, read, send, stop, address };
}

it("runs Pakshi beside an app that has only Wrangler", async () => {
  const files = {
    "src/worker.ts": worker,
    "src/site.ts": siteWith('heading: field.text({ default: "Harbour" })'),
  };
  const { app, save, see, read, send, stop, address } = await startApp(files);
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
  const second = await startApp(files, app);
  await second.see("Another copy of this app runs");

  await stop("SIGINT");
  await expect.poll(() => read("/own")).toBe("");
}, 150_000);

it("says what an app has to add before it starts anything", async () => {
  const { see, read } = await startApp({
    "wrangler.json": JSON.stringify({ ...wranglerConfig("harbour"), services: [] }),
    "src/worker.ts": worker,
    "src/site.ts": siteWith("heading: field.text()"),
  });
  await see('"services": [{ "binding": "PAKSHI", "service": "harbour-runtime"');
  expect(await read("/own")).toBe("");
});

it("uses only the app session for a visitor and their private files, even when the session store fails", async () => {
  const { see, printed, address } = await startApp({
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
    if (request.headers.get("Cookie") === "app=expired") throw new Error("Session store is unavailable for asha@home.example");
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
  const expired = { Cookie: "app=expired" };
  const guest = await fetch(address, { headers: expired });
  expect(guest.status).toBe(200);
  expect(await guest.json()).toBeNull();
  expect((await fetch(url, { headers: expired })).status).toBe(403);
  await see("withPakshi could not read visitor. Nobody is signed in");
  expect(printed()).toContain("level: 'warn'");
  expect(printed()).not.toMatch(/Session store is unavailable|asha@home\.example/u);
}, 90_000);
