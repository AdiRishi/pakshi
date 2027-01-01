import {
  ActionMenu,
  askAndRun,
  Board,
  Button,
  Calendar,
  type CalendarView,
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
  UiClock,
} from "@repo/ui";
import { screen } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { assert, expect, test } from "vitest";

import { press, settle, show } from "./show.tsx";

const question: Question = {
  kind: "delete",
  question: "Delete the page?",
  consequence: "Visitors can't open it any more.",
  confirm: "Delete it",
};

/** What an agent gets back when it presses a button by its text. */
async function agentPresses(ref: string, text?: string) {
  const result = await pageAgent().act({
    steps: [{ ref, action: "press", args: text === undefined ? [] : [text] }],
  });
  await settle();
  return result;
}

test("only a person can approve deletion from a button or menu", async () => {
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
    expect((await agentPresses(ref, text)).ok).toBe(true);
    const blocked = await agentPresses("Delete the page?", "Delete it");
    expect(blocked.ok).toBe(false);
    expect(blocked.error?.message).toContain(question.consequence);
    expect(done).toEqual([]);
    await press("Cancel");
  }

  await press("Delete…");
  await press("Delete it");
  expect(done).toEqual(["button"]);
});

test("an agent can prepare a refund that only a person can issue", async () => {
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
  const again = await pageAgent().act({
    steps: [
      { ref: "Amount", action: "setValue", args: [500] },
      { ref: "Amount", action: "expect", args: [500] },
    ],
  });
  expect(again.ok).toBe(true);
  expect((await agentPresses("Refund it")).error?.message).toContain("Rohan gets the money back.");
  expect(refunded).toEqual([]);

  await press("Refund it");
  expect(refunded).toEqual([500_00]);
});

test("moving an applicant to Offered requires approval while moving to Seen does not", async () => {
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
  expect((await agentPresses("Offer a place", "Send the offer")).error?.message).toContain(
    "Tara Whitlock gets an email.",
  );
  expect(moves).toEqual([]);
  await press("Send the offer");
  expect(moves).toEqual(["offered"]);

  await move("Seen");
  await settle();
  expect(moves).toEqual(["offered", "seen"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("approving one queued deletion leaves the next one for a separate decision", async () => {
  const deleted: string[] = [];
  show(null);
  const requests = ["News", "Guides"].map((page) =>
    askAndRun({ ...question, question: `Delete ${page}?` }, () => void deleted.push(page)),
  );
  await screen.findByRole("alertdialog", { name: "Delete News?" });
  await press("Delete it");
  await screen.findByRole("alertdialog", { name: "Delete Guides?" });
  await press("Cancel");
  await Promise.all(requests);
  expect(deleted).toEqual(["News"]);
});

test("the agent reads the order status, item quantity, payment and history in context", async () => {
  const at = Date.parse("2025-01-19T11:00:00Z");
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
  expect(read["Order #1240"]).toEqual(["To send", "Pack it and send it"]);
  expect(read.Payment).toEqual([expect.stringMatching(/Paid with.*UPI/u)]);
  expect(read.Items).toEqual([expect.stringMatching(/Bagru kurta.*2.*₹3,798/u)]);
  expect(read["What happened"]).toEqual([expect.stringMatching(/Farid paid.*16:30/u)]);
});

/** What a router has. The component that gets it fills it. */
const Link = ({ children, ...props }: ComponentProps<"a">) => (
  <a href="#there" {...props}>
    {children}
  </a>
);
const link = <Link />;

const pressable = () =>
  pageAgent()
    .snapshot()
    .filter(({ offPage, actions }) => !offPage && actions.includes("press"))
    .map(({ label }) => label);

test("an agent can find the current lesson page by name even with a menu count", async () => {
  show(
    <Shell
      brand="School"
      home={link}
      menu={[
        {
          places: [
            {
              label: "School",
              places: [{ label: "Lessons", link, isHere: true, useCount: () => 3 }],
            },
          ],
        },
      ]}
    >
      <Page title="Lessons">Choir</Page>
    </Shell>,
  );
  await settle();
  expect(pressable()).toEqual(
    expect.arrayContaining(["Skip to the content", "School", "Lessons", "Menu School Lessons"]),
  );
});

test("an agent can find the order links and export the page", async () => {
  let exported = false;
  show(
    <Page
      title="Orders"
      back={{ label: "Home", link }}
      tabs={<PageTabs label="Parts" links={[{ label: "Paid", link }]} />}
      actions={[
        {
          label: "Export",
          onAction: () => {
            exported = true;
          },
        },
      ]}
    >
      <TextLink link={link}>tom@example.com</TextLink>
      <LinkList label="Waiting" rows={[{ id: "new", label: "New enquiries", link }]} />
      <Disclosure title="Quote" isOpen={false} onOpenChange={() => {}}>
        My father knew the vat by its smell.
      </Disclosure>
    </Page>,
  );
  await settle();
  expect(pressable()).toEqual(
    expect.arrayContaining(["Home", "Paid", "tom@example.com", "New enquiries", "Quote", "Export"]),
  );
  await agentPresses("Export");
  expect(exported).toBe(true);
});

function Lessons({ initial }: { initial: CalendarView }) {
  const [view, setView] = useState(initial);
  return (
    <Calendar
      label="Lessons"
      view={view}
      onView={setView}
      events={[{ id: "choir", title: "Choir", start: "2020-12-29T18:30", end: "2020-12-29T20:00" }]}
      linkTo={() => link}
      onAdd={() => {}}
    />
  );
}

test("an agent can open the week of a lesson from another day in the month", async () => {
  show(<Lessons initial={{ day: "2020-12-01", span: "month" }} />);
  await settle();
  expect(pressable()).toEqual(
    expect.arrayContaining([
      "Previous month",
      "Next month",
      expect.stringMatching(/^Choir.*18:30/u),
    ]),
  );
  const day = pageAgent()
    .snapshot()
    .find(({ label, offPage }) => !offPage && label === "Tue, 29 Dec 2020");
  assert.isDefined(day);
  const result = await agentPresses(day.ref);
  expect(result.error?.message ?? result.ok).toBe(true);
  const week = pageAgent()
    .snapshot()
    .find(({ component, offPage }) => !offPage && component === "week");
  assert.isDefined(week?.items);
  expect(week.items).toContainEqual({
    value: "choir",
    label: expect.stringMatching(/^Choir.*18:30/u),
  });
});

test("an agent can switch the lesson calendar from week to month", async () => {
  show(<Lessons initial={{ day: "2020-12-29", span: "week" }} />);
  await settle();
  expect(pressable()).toEqual(
    expect.arrayContaining(["Previous week", "Today", "Next week", "Add"]),
  );
  const span = () =>
    pageAgent()
      .snapshot()
      .find(({ component, offPage }) => !offPage && component === "select");
  expect(span()?.value).toBe("week");
  expect(span()?.items?.map(({ label }) => label)).toEqual(
    expect.arrayContaining(["Week", "Month"]),
  );
  const result = await pageAgent().act({
    steps: [{ ref: "Show", action: "setValue", args: ["Month"] }],
  });
  await settle();
  expect(result.error?.message ?? result.ok).toBe(true);
  expect(span()?.value).toBe("month");
  expect(pressable()).toContain("Tue, 29 Dec 2020");
});

test("the agent opens the named order instead of a similar order or its customer", async () => {
  const opened: string[] = [];
  const route = (path: string) => (
    <Link
      href={path}
      onClick={(event) => {
        event.preventDefault();
        opened.push(path);
      }}
    />
  );
  show(
    <DataTable
      label="Orders"
      rows={[
        { id: "first", number: "10420", total: "£50" },
        { id: "second", number: "1042", total: "£5" },
      ]}
      title={{
        name: "number",
        label: "Order",
        textOf: ({ number }) => `Order ${number}`,
        linkTo: ({ id }) => route(`/orders/${id}`),
      }}
      columns={[
        { name: "customer", label: "Customer", cell: () => <a href="/people/rohan">Rohan</a> },
        { name: "total", label: "Total", isSortable: true, cell: ({ total }) => total },
      ]}
      views={[]}
      view={openView({ id: "all", name: "All", view: {} })}
      onView={() => {}}
      empty={{ title: "None" }}
    />,
  );
  await settle();
  expect(pressable()).toEqual(expect.arrayContaining(["Filter", "Columns", "Total"]));
  const results = await pageAgent().query({ kind: "data-table" });
  if ("error" in results) throw new Error(results.error);
  const [orders] = results;
  const row = orders?.items?.find(({ label }) => /^Order 1042\b/u.test(label));
  if (!orders || !row) throw new Error("Order 1042 is missing");
  expect(row.label).toContain("£5");
  const result = await pageAgent().act({
    steps: [{ ref: orders.ref, action: "openRow", args: [row.value] }],
  });
  expect(result.ok).toBe(true);
  expect(opened).toEqual(["/orders/second"]);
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

test("an agent has to give a whole day and time before a lesson moves", async () => {
  const moved: string[] = [];
  show(
    <Calendar
      label="Lessons"
      view={{ day: "2026-12-29", span: "week" }}
      onView={() => {}}
      events={[{ id: "choir", title: "Choir", start: "2026-12-29T18:30", end: "2026-12-29T20:00" }]}
      linkTo={() => link}
      onMove={(_, { start }) => void moved.push(start)}
    />,
  );
  await settle();
  for (const start of ["2026-12-30", "2026-12-30T25:00", "2026-12-30T9:00"]) {
    const { error } = await pageAgent().act({
      steps: [{ ref: "Lessons", action: "moveEvent", args: ["choir", start] }],
    });
    expect(error?.message ?? "It moved").toContain('such as "2026-12-29T18:30"');
  }
  await settle();
  expect(moved).toEqual([]);
});

test("an agent cannot move a lesson to a time that the clocks skip", async () => {
  const moved: string[] = [];
  function Spring({ day }: { day: string }) {
    return (
      <UiClock clock={{ locale: "en-GB", timeZone: "Europe/London" }}>
        <Calendar
          label="Lessons"
          view={{ day, span: "week" }}
          onView={() => {}}
          events={[{ id: "choir", title: "Choir", start: `${day}T18:30`, end: `${day}T19:30` }]}
          linkTo={() => link}
          onMove={(_, { start }) => void moved.push(start)}
        />
      </UiClock>
    );
  }
  const move = async (start: string) => {
    const { error } = await pageAgent().act({
      steps: [{ ref: "Lessons", action: "moveEvent", args: ["choir", start] }],
    });
    await settle();
    return error?.message ?? "It moved";
  };
  // London goes from 01:00 to 02:00 on this day, so a lesson can't begin or end in between.
  const { rerender } = show(<Spring day="2027-03-27" />);
  await settle();
  expect(await move("2027-03-28T01:30")).toMatch(/clocks skip/u);
  expect(await move("2027-03-28T00:30")).toMatch(/clocks skip/u);
  expect(moved).toEqual([]);
  expect(await move("2027-03-28T02:00")).toBe("It moved");

  // This hour comes twice.
  rerender(<Spring day="2027-10-30" />);
  await settle();
  expect(await move("2027-10-31T01:30")).toBe("It moved");
  expect(moved).toEqual(["2027-03-28T02:00", "2027-10-31T01:30"]);
});
