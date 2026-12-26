import type { Limits } from "@repo/cloud-contract/limits";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const email = {
  from: { name: "Walks", email: "hello@walks.example" },
  to: "asha@home.example",
  subject: "Hello",
  text: "Hello",
  html: "<p>Hello</p>",
};

it("counts codes, letters and other emails of a project apart, up to its own number", async () => {
  const limits: Limits = { forAll: 1, sites: [{ name: "emails", emailsADay: 2 }] };
  await env.DIRECTORY.put("limits", JSON.stringify(limits));
  const send = async (purpose: "code" | "letter" | "notice") => {
    try {
      await exports.Email({ props: { project: "emails" } }).send(email, { purpose });
      return "sent";
    } catch (error) {
      return error;
    }
  };
  for (let one = 0; one < 4; one += 1) expect(await send("letter")).toBe("sent");
  expect(await send("letter")).toMatchObject({
    code: "E_DAILY_LIMIT_EXCEEDED",
    roomAt: expect.any(Number),
  });
  expect(await send("code")).toBe("sent");
  expect(await send("notice")).toBe("sent");
});
