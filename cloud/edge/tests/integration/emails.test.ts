import type { MailService } from "@repo/cloud-contract/limits";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, expect, it } from "vitest";

const email = {
  from: { name: "Walks", email: "hello@walks.example" },
  to: "asha@home.example",
  subject: "Hello",
  text: "Hello",
  html: "<p>Hello</p>",
};

const send = async () =>
  exports.Email({ props: { project: "emails" } }).send(email, { purpose: "notice" });
const bind = (service: MailService) => Object.assign(env, { MAIL: service });
afterEach(() => {
  Reflect.deleteProperty(env, "MAIL");
});

it("carries the active first-use window to the host without charging the project a second time", async () => {
  const until = Date.now() + 12345;
  const usage = env.USAGE.getByName("emails");
  await runInDurableObject(usage, (_, state) =>
    state.storage.kv.put("emails notice", { amount: 1, until }),
  );
  bind({
    async send(request, previous, start) {
      expect(request).toEqual({ project: "emails", previewId: null, purpose: "notice" });
      expect(await previous()).toEqual({ notice: { amount: 1, until } });
      await start();
      return { kind: "sent" };
    },
  });
  await send();
  bind({
    async send(_, previous) {
      const { notice } = await previous();
      return { kind: "wait", roomAt: notice?.amount === 1 ? notice.until : null };
    },
  });
  await expect(send()).rejects.toMatchObject({ code: "E_DAILY_LIMIT_EXCEEDED", roomAt: until });
});

it("reports unavailable admission separately from a daily refusal", async () => {
  bind({
    async send() {
      throw new Error("Unavailable");
    },
  });
  await expect(send()).rejects.toMatchObject({ code: "E_MAIL_UNAVAILABLE" });
  bind({
    async send() {
      return { kind: "unavailable" };
    },
  });
  await expect(send()).rejects.toMatchObject({ code: "E_MAIL_UNAVAILABLE" });
});

it("preserves an accepted send after a lost accounting reply", async () => {
  bind({
    async send(_, __, start) {
      await start();
      throw new Error("Lost reply");
    },
  });
  await expect(send()).resolves.toMatchObject({ messageId: expect.any(String) });
});

it("tells the Runtime the address that a project's emails come from", async () => {
  const sender = await exports.Email({ props: { project: "songs" } }).sender();
  expect(sender).toBe("songs@mail.sites.example");
});
