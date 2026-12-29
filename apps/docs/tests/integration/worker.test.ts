/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="@cloudflare/workers-types" />
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { site } from "../../src/site";
import worker from "../../src/worker";
import { local } from "../local";

const open = (path: string, init?: RequestInit) =>
  worker.fetch(
    new Request(new URL(path, "https://site.test"), init),
    env,
    createExecutionContext(),
  );

it("keeps interviews off the radio site until the producer publishes them", async () => {
  const listener = await local.visitor();
  const interview = { title: "First light", story: "We go on air at dawn." };
  const { id } = await listener.run(() => site.system.data.interviews.drafts.create(interview));
  const before = await open("/journal");
  expect(before.status).toBe(200);
  expect(await before.text()).not.toContain("First light");
  expect((await open("/journal/first-light")).status).toBe(404);

  await local.publish("interviews", interview, { id });
  const journal = await open("/journal");
  expect(await journal.text()).toContain('href="/journal/first-light"');
  const published = await open("/journal/first-light");
  expect(published.status).toBe(200);
  expect(await published.text()).toContain(interview.story);
});

it("still serves the station's current show at its original address", async () => {
  const playing = await open("/api/playing");
  expect(playing.status).toBe(200);
  expect(await playing.json()).toEqual({ show: "Coastal voices", frequency: "98.7 FM" });
});

it("delivers the HTML form to the producer and returns the listener to the contact page", async () => {
  const listener = await local.visitor();
  const message = { email: "jo@example.com", message: "When is the next show?" };
  const body = new URLSearchParams();
  let action = "";
  const page = new HTMLRewriter()
    .on('form[method="post"]', {
      element(form) {
        action = form.getAttribute("action") ?? "";
      },
    })
    .on("form input, form textarea", {
      element(input) {
        const name = input.getAttribute("name");
        if (name === "email" || name === "message") body.set(name, message[name]);
        else if (name) body.set(name, input.getAttribute("value") ?? "");
      },
    });
  await page.transform(await open("/contact")).text();
  await local.advance("1 minute");
  const sent = await open(action, {
    method: "POST",
    redirect: "manual",
    headers: { Referer: await listener.run(() => site.url("/contact")) },
    body,
  });
  expect(sent.status).toBe(303);
  const location = sent.headers.get("location");
  if (!location) throw new Error("The listener didn't receive a return address.");
  expect(location).toContain("/contact?sent=enquiries#form-enquiries");
  const thanks = await open(location);
  expect(thanks.status).toBe(200);
  expect(await thanks.text()).not.toContain("<form");
  expect(await listener.run(() => site.system.data.enquiries.all())).toMatchObject([message]);
});
