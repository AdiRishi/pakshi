/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="@cloudflare/workers-types" />
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";

import { site } from "../src/site";
import worker from "../src/worker";
import { local } from "./local";

export const open = (path: string, init?: RequestInit) =>
  worker.fetch(
    new Request(new URL(path, "https://site.test"), init),
    env,
    createExecutionContext(),
  );

export async function sendEnquiry(message: { email: string; message: string }) {
  const reader = await local.visitor();
  const contact = await open("/contact");
  expect(contact.status).toBe(200);
  let action = "";
  let body: FormData | URLSearchParams = new URLSearchParams();
  const page = new HTMLRewriter()
    .on('form[method="post"]', {
      element(form) {
        action = form.getAttribute("action") ?? "";
        if (form.getAttribute("enctype") === "multipart/form-data") body = new FormData();
      },
    })
    .on('form[method="post"] input, form[method="post"] textarea', {
      element(input) {
        if (input.hasAttribute("disabled")) return;
        const name = input.getAttribute("name");
        if (name === "email" || name === "message") body.set(name, message[name]);
        else if (name) body.set(name, input.getAttribute("value") ?? "");
      },
    });
  await page.transform(contact).text();
  expect(action).toBe("/pakshi/forms/enquiries");
  await local.advance("1 minute");
  const sent = await open(action, {
    method: "POST",
    redirect: "manual",
    headers: { Referer: await reader.run(() => site.url("/contact")) },
    body,
  });
  expect(sent.status).toBe(303);
  const location = sent.headers.get("location");
  expect.assert(location);
  expect(location).toContain("/contact?sent=enquiries#form-enquiries");
  const thanks = await open(location);
  expect(thanks.status).toBe(200);
  expect(await thanks.text()).not.toContain("<form");
  return reader.run(() => site.system.data.enquiries.all());
}
