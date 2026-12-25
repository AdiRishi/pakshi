import {
  ActionMenu,
  Board,
  Button,
  Calendar,
  DataTable,
  Facts,
  Disclosure,
  FormDialog,
  LinkList,
  Mark,
  MoneyField,
  NextStep,
  openView,
  Page,
  pageAgent,
  PageTabs,
  Section,
  Shell,
  TextLink,
  Timeline,
  useForm,
  type Question,
} from "@repo/ui";
import { screen } from "@testing-library/react";
import type { ComponentProps } from "react";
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

test("two questions at the same time wait for each other", async () => {
  const done: string[] = [];
  const both = ["one", "two"].map((name) => ({
    label: name,
    onAction: () => void done.push(name),
    asks: { ...question, question: `Delete ${name}?` },
  }));
  show(both.map((action) => <Button key={action.label} {...action} />));
  await press("one");
  await press("two");
  expect(screen.getByRole("alertdialog").textContent).toContain("Delete one?");
  await press("Delete it");
  expect(screen.getByRole("alertdialog").textContent).toContain("Delete two?");
  await press("Cancel");
  expect(done).toEqual(["one"]);
});

test("an agent reads what a person reads on an order", async () => {
  const at = Date.now();
  show(
    <Page
      title="Order #1240"
      state={<Mark tone="waiting">To send</Mark>}
      aside={
        <Section title="Payment">
          <Facts items={[["Paid with", "UPI"]]} />
        </Section>
      }
    >
      <NextStep title="Pack it and send it" />
      <Section title="Items">
        <table>
          <tbody>
            <tr>
              <td>Bagru kurta</td>
              <td>2</td>
              <td>₹3,798</td>
            </tr>
          </tbody>
        </table>
        <Button label="Copy the items" onAction={() => {}} />
      </Section>
      <Section title="What happened">
        <Timeline label="What happened" items={[{ id: "paid", at, title: "Farid paid" }]} />
      </Section>
    </Page>,
  );
  await settle();
  const read = Object.fromEntries(
    pageAgent()
      .snapshot()
      .filter(({ component, offPage }) => component === "text" && !offPage)
      .map(({ label, items }) => [label, items?.map((item) => item.label)]),
  );
  expect(read).toEqual({
    "Order #1240": ["To send", "Pack it and send it"],
    Payment: ["Paid with, UPI"],
    Items: ["Bagru kurta, 2, ₹3,798"],
    "What happened": [expect.stringMatching(/^Farid paid, Today, \d\d:\d\d$/u)],
  });
});

/** What a router has. The component that gets it fills it. */
const Link = ({ children, ...props }: ComponentProps<"a">) => (
  <a href="#there" {...props}>
    {children}
  </a>
);
const link = <Link />;

test("whatever a person can press, an agent finds by its name", async () => {
  const lesson = {
    id: "choir",
    title: "Choir",
    start: "2026-12-29T18:30",
    end: "2026-12-29T20:00",
  };
  const calendar = {
    label: "Lessons",
    onView: () => {},
    events: [lesson],
    linkTo: () => link,
    onAdd: () => {},
  };
  show(
    <Shell
      brand="School"
      home={link}
      menu={[
        {
          places: [
            {
              label: "School",
              link,
              isUnfolded: true,
              places: [{ label: "Lessons", link, useCount: () => 3 }],
            },
          ],
        },
      ]}
    >
      <Page
        title="Orders"
        back={{ label: "Home", link }}
        tabs={<PageTabs label="Parts" links={[{ label: "Paid", link }]} />}
        actions={[{ label: "Export", onAction: () => {} }]}
      >
        <TextLink link={link}>tom@example.com</TextLink>
        <LinkList label="Waiting" rows={[{ id: "new", label: "New enquiries", link }]} />
        <Disclosure title="Quote" isOpen={false} onOpenChange={() => {}}>
          My father knew the vat by its smell.
        </Disclosure>
        <Calendar {...calendar} view={{ day: "2026-12-29", span: "week" }} />
        <Calendar {...calendar} view={{ day: "2026-12-29", span: "month" }} />
        <DataTable
          label="Orders"
          rows={[{ id: "1", name: "Order 1" }]}
          total={1}
          title={{ name: "name", label: "Order", textOf: ({ name }) => name, linkTo: () => link }}
          columns={[{ name: "total", label: "Total", isSortable: true, cell: () => "£5" }]}
          views={[]}
          view={openView({ id: "all", name: "All", view: {} })}
          onView={() => {}}
          empty={{ title: "None" }}
        />
      </Page>
    </Shell>,
  );
  await settle();

  const found = pageAgent()
    .snapshot()
    .filter(({ offPage }) => !offPage)
    .map((entry) => JSON.stringify(entry));
  const items = await Promise.all(
    ["week", "data-table"].map(async (kind) => JSON.stringify(await pageAgent().query({ kind }))),
  );
  const all = [...found, ...items].join("\n");
  const missing = [...document.querySelectorAll("a[href], button")]
    .filter((element) => !element.closest("[data-agent-hidden]"))
    .map((element) => element.getAttribute("aria-label") ?? element.textContent.trim())
    .filter((name) => !all.includes(JSON.stringify(name).slice(1, -1)));
  expect(missing).toEqual([]);
});

test("an agent can move a lesson that ends at midnight", async () => {
  const moved: { start: string; end: string }[] = [];
  show(
    <Calendar
      label="Lessons"
      view={{ day: "2026-12-29", span: "week" }}
      onView={() => {}}
      events={[
        { id: "late", title: "Late choir", start: "2026-12-29T22:00", end: "2026-12-29T23:00" },
      ]}
      linkTo={() => link}
      onMove={(_, to) => void moved.push(to)}
      hours={[8, 24]}
    />,
  );
  await settle();
  const { ok, error } = await pageAgent().act({
    steps: [{ ref: "Lessons", action: "moveEvent", args: ["late", "2026-12-30T23:00"] }],
  });
  await settle();
  expect(error?.message ?? ok).toBe(true);
  expect(moved).toEqual([{ start: "2026-12-30T23:00", end: "2026-12-31T00:00" }]);
});
