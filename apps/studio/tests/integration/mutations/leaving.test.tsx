import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";

import { ask } from "../../../src/api.ts";
import { useRecorded } from "../../../src/mutations/use-recorded.ts";
import { answerStaff } from "../studio.tsx";

const readItems = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: ["stock.commitments"] });

/** How many orders wait for the scarf, beside a dialog that staff can leave while it saves. */
function Shelf() {
  const [isOpen, setIsOpen] = useState(true);
  const { data = [] } = useQuery(ask("stock.commitments", { item: "scarf" }));
  return (
    <>
      <p>{data.length} waiting</p>
      <button onClick={() => setIsOpen(false)}>Leave</button>
      {isOpen && <Receive />}
    </>
  );
}
function Receive() {
  const { decision } = useRecorded(readItems);
  const receive = () =>
    decision.send("stock.adjust", (once) => ({
      once,
      location: "main",
      reason: "received",
      lines: [{ item: "scarf", units: 2 }],
      note: null,
    }));
  return (
    <button
      onClick={() => {
        receive().catch(reportError);
      }}
    >
      Receive
    </button>
  );
}

it("reads the page again when the answer is lost only after staff have left", async () => {
  const reply = Promise.withResolvers<Response>();
  let isSaved = false;
  const order = { id: "1", number: "1001", name: "Asha", at: 0, units: 2 };
  answerStaff<"stock.adjust" | "stock.commitments">(({ call }) => {
    if (call === "stock.commitments") return Response.json({ ok: isSaved ? [] : [order] });
    isSaved = true;
    return reply.promise;
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Shelf />
    </QueryClientProvider>,
  );
  await screen.findByText("1 waiting");
  fireEvent.click(screen.getByRole("button", { name: "Receive" }));
  fireEvent.click(screen.getByRole("button", { name: "Leave" }));
  reply.reject(new TypeError("Failed to fetch"));
  expect(await screen.findByText("0 waiting")).toBeDefined();
});
