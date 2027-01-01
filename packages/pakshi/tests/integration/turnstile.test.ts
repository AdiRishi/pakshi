import { action, defineSite, field, turnstileRoute, formChallenge, form, records } from "pakshi";
import { connect, serve } from "pakshi/worker";
import { expect } from "vitest";

import { test } from "../support/local.ts";

const site = defineSite({
  name: "Reviews",
  timeZone: "Europe/London",
  languages: ["en"],
  turnstile: true,
  email: { from: "desk@shop.example" },
  accounts: { join: "anyone" },
  data: {
    proposals: records({
      fields: { request: field.text(), body: field.text() },
      unique: ["request"],
    }),
    contact: form({ fields: { body: field.text() } }),
  },
});

test("checks the registered action even on a direct call, and only after sign-in for a review", async ({
  local,
}) => {
  const { visit, runtime } = await local.site(site);
  const submitted: string[] = [];
  const write = (signedIn: boolean) =>
    action({
      turnstile: true,
      signedIn,
      input: { body: field.text() },
      run: ({ input }) => submitted.push(input.body),
    });
  const comment = write(false);
  const review = write(true);
  for (const [name, operation] of Object.entries({ comment, review })) {
    // SAFETY: These actions carry the server metadata that the public type hides.
    connect(operation as never, { file: "src/reviews.ts", name });
  }
  const send = async (which: typeof comment, body: FormData, cookie = "") =>
    // SAFETY: Both actions were registered above with the Worker.
    (await visit(() => serve(which as never, body), cookie)).result;
  const post = new FormData();
  post.set("body", "Well made");
  expect((await visit(() => comment({ body: "direct" }))).result).toMatchObject({ ok: false });
  expect(await send(review, post)).toMatchObject({
    answer: { code: "sign_in" },
    signIn: { waits: true },
  });
  const { result: account } = await visit(() =>
    site.system.accounts.add({ email: "reader@shop.example" }),
  );
  const cookie = "__Host-pakshi-session=" + (await runtime.signIn(account.id));
  expect((await visit(() => review({ body: "direct" }), cookie)).result).toMatchObject({
    ok: false,
  });
  const describe = new FormData();
  describe.set("pakshi.describe", "");
  const commentDescription = await send(comment, describe);
  const reviewDescription = await send(review, describe, cookie);
  expect.assert(
    commentDescription &&
      typeof commentDescription === "object" &&
      "turnstile" in commentDescription &&
      typeof commentDescription.turnstile === "string",
  );
  expect.assert(
    reviewDescription &&
      typeof reviewDescription === "object" &&
      "turnstile" in reviewDescription &&
      typeof reviewDescription.turnstile === "string",
  );
  expect(commentDescription.turnstile).toMatch(/^[a-f0-9]{32}$/u);
  post.set("pakshi.turnstile", "local-" + commentDescription.turnstile);
  expect(await send(review, post, cookie)).toMatchObject({ answer: { ok: false } });
  expect(submitted).toEqual([]);
  expect(await send(comment, post)).toMatchObject({ answer: { ok: true } });
  post.set("pakshi.input", JSON.stringify({ body: "Very durable" }));
  post.set("pakshi.turnstile", "local-" + reviewDescription.turnstile);
  expect(await send(review, post, cookie)).toMatchObject({ answer: { ok: true } });
  expect(submitted).toEqual(["Well made", "Very durable"]);
});

test("binds plain markup to its route and consumes the proof outside customer fields", async ({
  local,
}) => {
  const { visit } = await local.site(site);
  const contact = turnstileRoute("ask-owner");
  const other = turnstileRoute("guest-comment");
  const { result: html } = await visit(() => contact.html());
  const key = html.match(/data-pakshi-verify="([a-f0-9]+)"/u)?.[1];
  expect(key).toBeDefined();
  const draft = new FormData();
  draft.set("message", "hello");
  draft.set("pakshi.turnstile", "local-" + key);
  await expect(visit(() => other.verify(draft))).rejects.toMatchObject({ code: "invalid" });
  draft.set("pakshi.turnstile", "local-" + key);
  await visit(() => contact.verify(draft));
  expect([...draft]).toEqual([["message", "hello"]]);
  // SAFETY: This fixture defines contact, while the test project registers a different site.
  expect((await visit(() => formChallenge("contact" as never, "Thank you"))).result).toContain(
    "data-pakshi-verify=",
  );
});

test("keeps a single proposal for one business key when both concurrent validations pass", async ({
  local,
}) => {
  const { visit } = await local.site(site);
  const propose = action({
    turnstile: true,
    input: { request: field.text(), body: field.text() },
    async run({ input }) {
      await site.system.data.proposals.upsert({ request: input.request }, { body: input.body });
    },
  });
  // SAFETY: The test registers the same action metadata as the build plugin.
  connect(propose as never, { file: "src/proposals.ts", name: "propose" });
  // SAFETY: The action has been registered with the Worker.
  const send = async (body: FormData) => (await visit(() => serve(propose as never, body))).result;
  const describe = new FormData();
  describe.set("pakshi.describe", "");
  const challenge = await send(describe);
  expect.assert(
    challenge &&
      typeof challenge === "object" &&
      "turnstile" in challenge &&
      typeof challenge.turnstile === "string",
  );
  const token = "local-" + challenge.turnstile;
  const attempt = () => {
    const post = new FormData();
    post.set("request", "proposal-42");
    post.set("body", "Plant trees");
    post.set("pakshi.turnstile", token);
    return send(post);
  };
  expect(await Promise.all([attempt(), attempt()])).toMatchObject([
    { answer: { ok: true } },
    { answer: { ok: true } },
  ]);
  const { result } = await visit(() => site.system.data.proposals.list({ limit: 10 }));
  expect(result.items).toMatchObject([{ request: "proposal-42", body: "Plant trees" }]);
});
