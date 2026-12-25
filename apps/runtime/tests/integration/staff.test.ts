import type { SiteDefinition } from "@repo/definition";
import { createStaffClient, StaffRefusal } from "@repo/staff-client";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const definition: SiteDefinition = {
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  email: { from: "hello@site.example" },
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};
const origin = "https://studio.example";

const deploy = async <Answer>(path: string, body: string) => {
  const response = await exports.default.fetch(
    new Request(origin + path, {
      method: "POST",
      headers: { Authorization: "Bearer deployer" },
      body,
    }),
  );
  return response.json<Answer>();
};

/** A browser that keeps its cookies, with Studio open. */
function openStudio() {
  let cookies: string[] = [];
  const get = (path: string, from = origin) =>
    exports.default.fetch(
      new Request(from + path, { headers: { Cookie: cookies.join("; ") }, redirect: "manual" }),
    );
  const keep = (response: Response) => {
    cookies = [
      ...cookies,
      ...response.headers.getSetCookie().map((cookie) => cookie.split(";")[0] ?? ""),
    ];
    return response;
  };
  const client = createStaffClient(async (path, { method = "GET", body = null }) =>
    keep(
      await exports.default.fetch(
        new Request(origin + path, {
          method,
          body,
          headers: { Origin: origin, Cookie: cookies.join("; ") },
        }),
      ),
    ),
  );
  return { ...client, get, keep };
}

async function openSite() {
  await deploy("/deploy/prepare", JSON.stringify(definition));
  await deploy("/deploy/activate", JSON.stringify({ release: 1 }));
}

it("lets the first owner in with a link from the command line", async () => {
  await openSite();
  const { url } = await deploy<{ url: string }>(
    "/deploy/owner",
    JSON.stringify({ email: "olga@site.example" }),
  );
  const studio = openStudio();
  await expect(studio.call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  await studio.signIn("sign_in.accept_invitation", {
    token: new URL(url).hash.slice(1),
    name: "Olga",
    password: "correct horse battery",
    getsEmails: true,
  });
  expect(await studio.call("staff.me", {})).toMatchObject({ name: "Olga", role: "owner" });
  await expect(
    studio.call("staff.invite", { email: "olga@site.example", role: "editor" }),
  ).rejects.toThrow(StaffRefusal);
});

it("keeps Studio's requests and the site's apart", async () => {
  await openSite();
  const site = exports.SiteApi({ props: { release: 1 } });
  for (const path of ["/staff/call", "/staff/sign-in", "/studio/", "/simulation/studio"]) {
    const method = path.startsWith("/staff") ? "POST" : "GET";
    const answer = await site.fetch(new Request(origin + path, { method }));
    expect(answer.status).toBe(404);
  }
  const page = await openStudio().get("/studio/invitation");
  expect(page.headers.get("Referrer-Policy")).toBe("no-referrer");
});

it("signs a developer in on their own computer only, and shows them the site's files", async () => {
  await openSite();
  const file = "/pakshi/files/none/photo.jpg";
  const studio = openStudio();
  expect((await studio.get("/simulation/studio")).status).toBe(404);
  expect(await (await studio.get(file)).text()).toBe("Not found");

  const local = "http://127.0.0.1:8787";
  const opened = studio.keep(await studio.get("/simulation/studio", local));
  expect(opened.headers.get("Location")).toBe(`${local}/studio/`);
  expect(await (await studio.get(file, local)).text()).toBe("There is no such file.");
});
