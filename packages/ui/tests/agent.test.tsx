import {
  ActionMenu,
  Board,
  Button,
  FormDialog,
  MoneyField,
  pageAgent,
  useForm,
  type Question,
} from "@repo/ui";
import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { press, settle, show } from "./show.tsx";

const question: Question = {
  kind: "delete",
  question: "Delete the page?",
  consequence: "Visitors can't open it any more.",
  confirm: "Delete it",
};

/** What an agent gets back when it presses a button by its text. */
async function agentPresses(ref: string, text?: string) {
  const { ok, error } = await pageAgent().act({
    steps: [{ ref, action: "press", args: text === undefined ? [] : [text] }],
  });
  await settle();
  return ok ? "done" : error?.message;
}

test("an agent can ask a question, and only a person can agree", async () => {
  const done: string[] = [];
  show(
    <>
      <Button label="Delete…" onAction={() => void done.push("button")} asks={question} />
      <ActionMenu
        label="More"
        groups={[[{ label: "Remove…", onAction: () => void done.push("menu"), asks: question }]]}
      />
    </>,
  );
  for (const [ref, text] of [["Delete…"], ["More", "Remove…"]] as const) {
    expect(await agentPresses(ref, text)).toBe("done");
    expect(await agentPresses("Delete the page?", "Delete it")).toContain(
      'Needs a person: "Visitors can\'t open it any more."',
    );
    expect(done).toEqual([]);
    await press("Cancel");
  }

  await press("Delete…");
  await press("Delete it");
  expect(done).toEqual(["button"]);
});

test("an agent can fill in a refund, and not send it", async () => {
  const refunded: (number | null)[] = [];
  function Refund() {
    const form = useForm<{ amount: number | null }>({
      saved: { amount: null },
      save: async ({ amount }) => void refunded.push(amount),
    });
    return (
      <FormDialog
        isOpen
        onOpenChange={() => {}}
        form={form}
        title="Refund order 1042"
        submit="Refund it"
        done="Refunded"
        needsPerson={{ kind: "refund", consequence: "Rohan gets the money back." }}
      >
        <MoneyField label="Amount" currency="INR" {...form.field("amount")} />
      </FormDialog>
    );
  }
  show(<Refund />);
  await settle();
  const filled = await pageAgent().act({
    steps: [{ ref: "Amount", action: "setValue", args: [500] }],
  });
  await settle();
  expect(filled.ok).toBe(true);
  expect(await agentPresses("Refund it")).toContain("Needs a person");
  expect(refunded).toEqual([]);

  await press("Refund it");
  expect(refunded).toEqual([500_00]);
});

test("a card that an agent carries to a column with a question waits for a person", async () => {
  const moves: string[] = [];
  const card = { id: "tara", name: "Tara Whitlock" };
  show(
    <Board
      label="Enquiries"
      columns={[
        { id: "new", name: "New", cards: [card] },
        { id: "seen", name: "Seen", cards: [] },
        {
          id: "offered",
          name: "Offered",
          cards: [],
          asks: ({ name }) => ({
            kind: "send",
            question: `Offer a place to ${name}?`,
            consequence: `${name} gets an email.`,
            confirm: "Send the offer",
          }),
        },
      ]}
      titleOf={({ name }) => name}
      onMove={({ to }) => void moves.push(to)}
    />,
  );
  const move = (column: string) =>
    pageAgent().act({ steps: [{ ref: "Enquiries", action: "moveCard", args: ["tara", column] }] });

  await move("Offered");
  await settle();
  expect(await agentPresses("Offer a place", "Send the offer")).toContain("Needs a person");
  expect(moves).toEqual([]);
  await press("Send the offer");
  expect(moves).toEqual(["offered"]);

  await move("Seen");
  await settle();
  expect(moves).toEqual(["offered", "seen"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
