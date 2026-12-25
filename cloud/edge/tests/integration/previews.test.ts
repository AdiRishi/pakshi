import type { Json } from "@repo/definition";
import { expect, it } from "vitest";

import { live, openWalks, preview } from "../walks.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const photo = new File([Uint8Array.fromBase64(png)], "hill.png", { type: "image/png" });

function send(photo?: File) {
  const body = new FormData();
  if (photo) body.set("photo", photo);
  return { method: "POST", body };
}

it("shows what the live site has, to nobody's search engine", async () => {
  const walks = await openWalks();
  await walks.open(live, "/book", send(photo));
  const answer = await walks.open(preview);
  const page = await answer.text();
  expect(page).toContain(`Asha https://${preview}/pakshi/files/`);
  expect(page).toContain("Nothing is saved, sent or paid here.");
  expect(answer.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(await (await walks.open(live)).text()).not.toContain("preview");
  expect((await walks.open("walks--ba9876543210.sites.example")).status).toBe(404);
});

it("shows pictures, also those that only this browser may see", async () => {
  const walks = await openWalks();
  await walks.open(live, "/book", send(photo));
  const page = await walks.open(preview);
  const [, address = ""] = /Asha (\S+?)</u.exec(await page.text()) ?? [];
  const cookie = page.headers.get("Set-Cookie")?.split(";")[0] ?? "";
  const picture = await walks.open(preview, address, { headers: { Cookie: cookie } });
  expect([picture.status, picture.headers.get("Content-Type")]).toEqual([200, "image/png"]);
  expect(picture.headers.get("X-Robots-Tag")).toBe("noindex");
  expect((await walks.open(preview, address)).status).toBe(403);
});

it("changes nothing, and says so to whoever tries", async () => {
  const walks = await openWalks();
  await walks.open(live, "/book", send());
  const before = await walks.readAll();
  const refer = { Referer: `https://${preview}/` };
  for (const path of ["/book", "/email", "/remind", "/pay", "/join"]) {
    const answer = await walks.open(preview, path, send());
    const why = await walks.open(preview, answer.headers.get("Location") ?? "", { headers: refer });
    const text = await why.text();
    expect(text).toContain("nothing is saved, sent or paid");
    expect(text).toContain(`href="https://${preview}/"`);
  }
  const form = await walks.open(preview, "/pakshi/forms/questions", {
    ...send(),
    headers: { ...refer, Accept: "application/json" },
  });
  expect(await form.json()).toMatchObject({ message: "This is a preview, so nothing was sent." });
  // The second one would be too often.
  await walks.open(preview, "/often");
  expect(await (await walks.open(preview, "/often")).text()).toContain("Welcome");
  expect(await walks.readAll()).toEqual(before);
});

it("knows nobody, also if somebody brings the cookies of the live site", async () => {
  const walks = await openWalks();
  const init = { headers: { Cookie: (await walks.signIn("asha@walks.example")).join("; ") } };
  expect(await (await walks.open(live, "/me", init)).text()).toContain("asha@walks.example");
  expect(await (await walks.open(preview, "/me", init)).text()).toContain("nobody");
});

it("has no page of Pakshi where something can be changed", async () => {
  const walks = await openWalks();
  const before = await walks.readAll();
  for (const [path, init] of [
    ["/pakshi/sign-in"],
    ["/pakshi/sign-in", { method: "POST", body: new URLSearchParams({ email: "a@b.example" }) }],
    ["/pakshi/account"],
    ["/pakshi/webhooks/stripe", { method: "POST", body: "{}" }],
    ["/pakshi/preview/0123456789"],
    ["/pakshi/files/1/hill.png", { method: "PUT", body: "a hill" }],
  ] as const)
    expect([path, (await walks.open(preview, path, init)).headers.get("Location")]).toEqual([
      path,
      "/pakshi/preview/only",
    ]);
  expect((await walks.open(preview, "/pakshi/handle", { method: "POST", body: "{}" })).status).toBe(
    404,
  );
  expect(await walks.readAll()).toEqual(before);
});

it("lets the code of the build ask only for what changes nothing", async () => {
  const walks = await openWalks();
  const before = await walks.readAll();
  const call = async (name: string, input: Json) => {
    const visitor = { session: null, guest: null, preview: null, address: null };
    const body = JSON.stringify({ call: name, input, visitor, extension: null, run: "a job" });
    return (await walks.askRuntime("/call", { method: "POST", body })).json();
  };
  const refused = { refused: { code: "preview" } };
  expect(await call("events.emit", { name: "booked", payload: {} })).toMatchObject(refused);
  expect(await call("a call of a later Pakshi", {})).toMatchObject(refused);
  for (const path of ["/job", "/clock", "/deploy/prepare", "/staff/call", "/simulation/settle"])
    expect((await walks.askRuntime(path, { method: "POST", redirect: "manual" })).status).toBe(303);
  expect(await walks.readAll()).toEqual(before);
});
