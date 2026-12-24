import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";

import { startSite } from "@pakshi/cli/testing";

const local = await startSite();
after(() => local.stop());

/** Signs a visitor in with the code from their email, as the form on the site does. */
async function signIn(email: string) {
  const post = (path: string, body: Record<string, string>) =>
    fetch(new URL("/__pakshi/auth/" + path, local.site), {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: new URL(local.site).origin },
      body: JSON.stringify(body),
    });
  await post("email-otp/send-verification-otp", { email, type: "sign-in" });
  const otp = (await local.emails()).findLast(({ to }) => to === email)?.text.match(/\d{6}/u)?.[0];
  assert(otp);
  const response = await post("sign-in/email-otp", { email, otp });
  const { user }: { user: { id: string } } = await response.json();
  const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
  return { id: user.id, cookie: cookies.join("; ") };
}

await test("someone whom staff give a walk can play its second stop", async () => {
  const sound = await readFile(new URL("../scripts/recordings/salt-marsh-2.mp3", import.meta.url));
  const file = new File([sound], "salt-marsh-2.mp3", { type: "audio/mpeg" });
  const saved = await local.staff.upload(file, { private: true }).send();
  assert(saved.status === "saved");
  const values = { walk: "salt-marsh", stop: 2, track: saved.file.id };
  await local.staff.page("data", "recordings")("create", { key: "salt-marsh-2", values });

  const { id, cookie } = await signIn("marie@example.com");
  const play = () =>
    fetch(new URL("/api/audio/en/salt-marsh/2", local.site), { headers: { Cookie: cookie } });
  assert.equal((await play()).status, 403);
  const { status } = await local.staff.page("access", "people")("run.give", {
    key: crypto.randomUUID(),
    input: { person: id, what: ["salt-marsh"] },
  });
  assert.equal(status, "done");
  assert.deepEqual(Buffer.from(await (await play()).arrayBuffer()), sound);
});
