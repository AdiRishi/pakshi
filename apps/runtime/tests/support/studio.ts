import { type PressedBy, type SiteDefinition, siteFormat } from "@repo/definition";
import { appUserHeader, type AppUser, type Json } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { codeFrom } from "@repo/testing/authenticator";
import { env, exports } from "cloudflare:workers";

import { openDeployer } from "../integration/deployer.ts";
import { rows } from "./database.ts";

export const studioAddress = "https://studio.example";
const siteAddress = "https://site.example";

const asDeployer = async () => openDeployer(studioAddress);
async function deploy<Answer>(path: string, body: SiteDefinition | Json) {
  const response = await (await asDeployer()).post(path, JSON.stringify(body));
  if (!response.ok)
    throw new Error(`${path} failed (${response.status}): ${await response.text()}`);
  return response.json<Answer>();
}

/** Runs the jobs and emails that wait. */
export const settle = async () => {
  await (await asDeployer()).post("/simulation/settle", "{}");
};
export const advanceTo = async (time: number) => {
  await (await asDeployer()).post("/simulation/advance", JSON.stringify({ to: time }));
};
/** The handlers that the Runtime started in the site, the oldest first. */
export const handlersSeen = async () =>
  (await env.SITE.fetch("https://site/seen")).json<string[]>();
export async function readEmails() {
  const response = await (await asDeployer()).get("/simulation/emails?skip=0");
  return response.json<{ to: string; replyTo: string | null; subject: string; text: string }[]>();
}

export const siteOf = (options: Partial<SiteDefinition>): SiteDefinition => ({
  format: siteFormat,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  email: { from: "hello@site.example" },
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...options,
});

export async function openSite(definition: SiteDefinition) {
  const { release } = await deploy<{ release: number }>("/deploy/prepare", definition);
  await activateRelease(release);
  return release;
}

export const activateRelease = (release: number) => deploy("/deploy/activate", { release });

/** What a browser asks on the site's own domain. The site passes it on. */
export const onSite = (path: string, init?: RequestInit) =>
  exports.default({ props: { door: "site" } }).fetch(new Request(siteAddress + path, init));

/** A browser that keeps its cookies, with Studio open. */
export function openStudio() {
  const jar = new Map<string, string>();
  const cookies = () => [...jar.values()].join("; ");
  const get = (path: string, from = studioAddress) =>
    exports.default.fetch(
      new Request(from + path, {
        headers: { Cookie: cookies(), "Sec-Fetch-Site": "same-origin" },
        redirect: "manual",
      }),
    );
  const keep = (response: Response) => {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      jar.set(pair.slice(0, pair.indexOf("=")), pair);
    }
    return response;
  };
  const request = async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("Cookie", cookies());
    return keep(
      await exports.default.fetch(new Request(studioAddress + path, { ...init, headers })),
    );
  };
  const send = (path: string, init: RequestInit) =>
    request(path, {
      ...init,
      headers: { ...Object.fromEntries(new Headers(init.headers)), Origin: studioAddress },
    });
  return { ...createStaffClient({ send }), get, keep, send, request };
}
export type Studio = ReturnType<typeof openStudio>;

async function join(url: string, name: string) {
  const studio = openStudio();
  await studio.signIn("sign_in.accept_invitation", {
    token: new URL(url).hash.slice(1),
    name,
    password: "correct horse battery",
    getsEmails: true,
  });
  return studio;
}

/** Opens Studio as the first owner. */
export async function openAsOwner(name = "Olga") {
  const email = `${name.toLowerCase()}@site.example`;
  const { url } = await deploy<{ url: string }>("/deploy/owner", { email });
  return join(url, name);
}

/** Opens Studio as a colleague with this role, in a browser of their own. */
export async function openAsColleague(
  owner: Studio,
  name: string,
  role: string,
  email = `${name.toLowerCase()}@site.example`,
) {
  const { url } = await owner.call("staff.invite", { email, role });
  return join(url, name);
}

/** Gives variants of a product their first price, in pence. */
export const setPrices = (
  studio: Studio,
  product: string,
  prices: Readonly<Record<string, number>>,
) =>
  studio.call("shop.set_prices", {
    changes: Object.entries(prices).map(([variant, amount]) => ({
      product,
      variant,
      price: { from: null, to: { $money: [amount, "GBP"] } },
    })),
  });

/** Every list of Studio starts like this. */
export const listing = { search: null, where: {}, orderBy: [], limit: 25, cursor: null };

/** Lets the site make one attempt of a job, beside what else is due. */
export async function deliverJob(
  job: { readonly id: string; readonly name: string; readonly payload: Json },
  attempt = 1,
) {
  await rows(
    `INSERT OR REPLACE INTO pakshi_jobs (id, name, payload, due_at, attempts, revision)
      VALUES (?, ?, ?, 0, ?, ?)`,
    job.id,
    job.name,
    JSON.stringify(job.payload),
    attempt - 1,
    crypto.randomUUID(),
  );
  await settle();
}

/** Asks as the site's own code does. */
export async function askAsSite(
  call: string,
  input: Json,
  pressedBy: PressedBy | null,
  /** The session cookie of a visitor, if a page asks for them, or the one of a guest. */
  who: string | { readonly guest: string } | (AppUser & { readonly guest?: string }) | null = null,
  release = 1,
  extension: string | null = null,
) {
  const user = typeof who === "object" && who && "id" in who ? who : null;
  const message = {
    actor: who === null ? "business" : "visitor",
    call,
    input,
    visitor: who && {
      session: typeof who === "string" ? who : null,
      guest: typeof who === "string" ? null : (who.guest ?? null),
      preview: null,
      address: null,
    },
    extension,
    run: null,
    pressedBy,
  };
  return exports.default({ props: { door: "site", release } }).fetch(
    new Request("https://runtime/call", {
      method: "POST",
      headers: user ? { [appUserHeader]: encodeURIComponent(JSON.stringify(user)) } : {},
      body: JSON.stringify(message),
    }),
  );
}

/** Each code counts once, and Studio also takes the ones before and after. So no test has to wait. */
const inTurn = [0, 1, -1];

/** Studio in a browser whose member of staff has the app on their phone. `asked` counts the codes. */
export async function withApp(studio: Studio) {
  const { address } = await studio.call("staff.connect_authenticator", {
    password: "correct horse battery",
  });
  await studio.call("staff.confirm_authenticator", { code: await codeFrom(address) });
  const asked: number[] = [];
  const client = createStaffClient({
    send: studio.send,
    askForCode: async () => {
      const later = inTurn[asked.length % inTurn.length];
      asked.push((await handlersSeen()).length);
      return codeFrom(address, later);
    },
  });
  return { ...client, asked };
}
