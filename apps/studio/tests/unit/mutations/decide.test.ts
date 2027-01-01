import {
  createStaffClient,
  decide,
  type Decision,
  type DecisionKey,
  type StaffClient,
} from "@repo/staff-client";
import { expect, it, vi } from "vitest";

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

const receive = (units: number) => (once: DecisionKey) => ({
  once,
  location: "main",
  reason: "received" as const,
  lines: [{ item: "scarf", units }],
  note: null,
});

/** A shop that answers when the test says so. `sent` has the input of each request that it got. */
function slowShop() {
  const sent: { readonly once: string; readonly lines: readonly { readonly units: number }[] }[] =
    [];
  const answers: PromiseWithResolvers<Response>[] = [];
  const client: Pick<StaffClient, "call"> = createStaffClient({
    send: (_path, { body }) => {
      if (typeof body === "string") sent.push(JSON.parse(body).input);
      const answer = Promise.withResolvers<Response>();
      answers.push(answer);
      return answer.promise;
    },
  });
  const answerOf = (index: number) => {
    const answer = answers[index];
    if (!answer) throw new Error(`The shop has no request ${index}.`);
    return answer;
  };
  return {
    client,
    sent,
    save: (index: number) => answerOf(index).resolve(Response.json({ ok: null })),
    lose: (index: number) => answerOf(index).reject(new TypeError("Failed to fetch")),
  };
}

it("sends nothing for a second click while the first is on its way, also with another number", async () => {
  const { client, sent, save } = slowShop();
  const delivery = decide<number>(client);
  const first = delivery.send("stock.adjust", receive(2), 2);
  expect(await delivery.send("stock.adjust", receive(2), 2)).toEqual({ status: "busy" });
  expect(await delivery.send("stock.adjust", receive(9), 9)).toEqual({ status: "busy" });
  save(0);
  expect(await first).toMatchObject({ status: "saved", typed: 2 });
  expect(sent).toHaveLength(1);

  const next = delivery.send("stock.adjust", receive(9), 9);
  save(1);
  expect(await next).toMatchObject({ status: "saved", typed: 9 });
  expect(sent[1]?.once).not.toBe(sent[0]?.once);
});

it("asks no more about a delivery that is settled while somebody waits to ask", async () => {
  const { client, sent, save, lose } = slowShop();
  const delivery = decide<number>(client);
  const first = delivery.send("stock.adjust", receive(2), 2);
  lose(0);
  await first;
  const asked = [delivery.settle(), delivery.settle()];
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  save(1);
  expect(await Promise.all(asked)).toEqual([
    expect.objectContaining({ status: "saved", typed: 2 }),
    undefined,
  ]);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

it("leaves the next decision alone when an abandoned one is answered late", async () => {
  const { client, sent, save, lose } = slowShop();
  const copy = decide<number>(client);
  const abandoned = copy.send("stock.adjust", receive(2), 2);
  copy.giveUp();
  const next = copy.send("stock.adjust", receive(5), 5);
  lose(1);
  await next;
  save(0);
  expect(await abandoned).toMatchObject({ status: "saved", typed: 2 });
  expect(copy.unanswered).toEqual([5]);

  const settled = copy.settle();
  save(2);
  expect(await settled).toMatchObject({ status: "saved", typed: 5 });
  expect(sent[2]).toEqual(sent[1]);
  expect(sent[1]?.once).not.toBe(sent[0]?.once);
});

it("takes only the key of the decision, also where the site's code can leave it out", () => {
  const sendAll = ({ send }: Decision<void>) => [
    send("stock.arrive", (once) => ({ id: "ship", units: 2, once })),
    // @ts-expect-error The key is missing.
    send("stock.arrive", () => ({ id: "ship", units: 2 })),
    // @ts-expect-error Nobody else can name a decision.
    send("stock.arrive", () => ({ id: "ship", units: 2, once: crypto.randomUUID() })),
    // @ts-expect-error A transfer has its key in `id`.
    send("stock.transfer", (key) => ({ id: "van", from: "main", to: "north", lines: [], key })),
    // @ts-expect-error The Runtime records no decision for it.
    send("stock.set_warnings", () => ({ changes: [] })),
  ];
  expect(sendAll).toBeTypeOf("function");
});
