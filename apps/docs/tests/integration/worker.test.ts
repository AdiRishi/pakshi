import { expect, it } from "vitest";

import { site } from "../../src/site";
import { open, sendEnquiry } from "../contact";
import { local } from "../local";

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
  const enquiry = { email: "jo@example.com", message: "When is the next show?" };
  expect(await sendEnquiry(enquiry)).toMatchObject([enquiry]);
});
