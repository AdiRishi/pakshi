import { createStaffClient, decide } from "@repo/staff-client";
import { expect, it } from "vitest";

it("keeps the key and the input when staff have to add a code from their app", async () => {
  const sent: string[] = [];
  const client = createStaffClient({
    askForCode: async () => "123456",
    send: async (_path, { body }) => {
      if (typeof body === "string") sent.push(body);
      return sent.length === 1
        ? Response.json({
            refused: {
              _tag: "Refusal",
              code: "second_step",
              message: "Enter a code.",
              fields: ["code"],
            },
          })
        : Response.json({ ok: { id: "refund" } });
    },
  });
  const approval = decide(client, "refund");
  const outcome = await approval.send("orders.approve_refund", (once) => ({
    id: "order",
    once,
    seen: "reviewed",
    for: { kind: "return", inspection: "shirts" },
  }));
  expect(outcome).toMatchObject({ status: "saved", value: { id: "refund" } });
  const input = {
    id: "order",
    once: "refund",
    seen: "reviewed",
    for: { kind: "return", inspection: "shirts" },
  };
  expect(sent.map((body) => JSON.parse(body))).toEqual([
    { call: "orders.approve_refund", input },
    { call: "orders.approve_refund", input, code: "123456" },
  ]);
});
