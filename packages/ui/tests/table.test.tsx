import {
  DataTable,
  openView,
  useCursorPages,
  type ListView,
  type SavedView,
  type Selected,
} from "@repo/ui";
import { screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";

import { press, settle, show, type } from "./show.tsx";

const rows = ["a", "b", "c", "d"].map((id) => ({ id, name: `Order ${id.toUpperCase()}` }));
const all: SavedView = { id: "all", name: "All", view: {} };
const paid: SavedView = {
  id: "paid",
  name: "Paid",
  view: { filters: { state: { choices: ["paid"] } } },
};

const refused: SavedView = {
  id: "refused",
  name: "Refused",
  view: { filters: { state: { choices: ["refused"] } } },
  empty: { title: "Nobody refused a parcel" },
};

/** The server narrows this one by more than a filter says. */
const late: SavedView = { id: "late", name: "Late", view: {} };

function Orders({
  onSelected,
  total = 240,
  seen,
}: {
  onSelected?: (selected: Selected) => void;
  total?: number;
  seen?: string;
}) {
  const [views, setViews] = useState<SavedView[]>([
    { ...all, canChange: true },
    paid,
    refused,
    late,
  ]);
  const [view, setView] = useState<ListView>(() => openView(all));
  const { cursor, pages } = useCursorPages(view);
  return (
    <>
      <output aria-label="Asked for">{JSON.stringify({ view, cursor })}</output>
      <DataTable
        label="Orders"
        rows={view.id === "refused" ? [] : rows}
        total={view.id === "refused" ? 0 : total}
        seen={seen}
        title={{ name: "name", label: "Order", isSortable: true, textOf: ({ name }) => name }}
        columns={[]}
        search="Search"
        filters={[
          {
            name: "state",
            label: "State",
            kind: "choice",
            choices: [
              { value: "paid", label: "Paid" },
              { value: "sent", label: "Sent" },
            ],
            alone: { value: "", label: "Nothing filled in" },
          },
        ]}
        view={view}
        onView={setView}
        views={views}
        onSaveView={(shown, { name }) => {
          const saved = { id: "mine", name, view: shown };
          setViews([...views, saved]);
          return Promise.resolve(saved);
        }}
        onDeleteView={(id) => {
          setViews(views.filter((one) => one.id !== id));
          return Promise.resolve();
        }}
        bulkActions={(selected) => [{ label: "Send", onAction: () => onSelected?.(selected) }]}
        pages={pages("after-d")}
        empty={{ title: "No orders yet" }}
      />
    </>
  );
}

const askedFor = (): { view: ListView; cursor: string | null } =>
  JSON.parse(screen.getByLabelText("Asked for").textContent);

const open = async (name: string) => {
  screen.getByRole("radio", { name: new RegExp(`^${name}`, "u") }).click();
  await press("Columns");
};

test("a range is chosen with Shift, and everything that matches except one row", async () => {
  const given: Selected[] = [];
  show(<Orders onSelected={(selected) => given.push(selected)} />);

  await press("Select Order A");
  await press("Select Order C", { shiftKey: true });
  await press("Send");
  expect(given.at(-1)).toMatchObject({
    count: 3,
    selection: { kind: "rows", ids: ["a", "b", "c"] },
  });

  await press("Select all on this page");
  await press("Select all 240");
  await press("Select Order B");
  await press("Send");
  expect(given.at(-1)).toMatchObject({
    count: 239,
    selection: { kind: "matching", except: ["b"] },
  });
});

test("a refresh cannot replace a matching selection with the latest rows", async () => {
  const given: Selected[] = [];
  function OrdersList() {
    const [refreshed, refresh] = useState(false);
    return (
      <>
        <button onClick={() => refresh(true)}>Refresh</button>
        <Orders
          seen={refreshed ? "later" : "original"}
          total={refreshed ? 61 : 60}
          onSelected={(selected) => given.push(selected)}
        />
      </>
    );
  }
  show(<OrdersList />);
  await press("Select all on this page");
  await press("Select all 60");
  await press("Refresh");
  await press("Select Order B");
  await press("Send");
  expect(given.at(-1)).toMatchObject({
    count: 59,
    total: 60,
    seen: "original",
    selection: { kind: "matching", except: ["b"] },
  });
});

test("a row that a filter takes away isn't a part of what somebody does next", async () => {
  show(<Orders />);
  await press("Select Order A");
  expect(screen.getByText("1 selected")).toBeTruthy();
  await open("Paid");
  expect(screen.queryByText("1 selected")).toBeNull();
});

test("a changed view can be kept under a name, with its filters and its order", async () => {
  show(<Orders />);
  await open("Paid");
  await press("Order");
  await press("Save this list");
  await type("Name", "Paid, by number");
  await press("Save list");

  expect(askedFor().view).toMatchObject({
    id: "mine",
    filters: { state: { choices: ["paid"] } },
    sort: { by: "name", isDescending: false },
  });
  expect(screen.getByRole("radio", { name: "Paid, by number" }).ariaChecked).toBe("true");
});

test("a view shows only what was filtered beyond it, and says when it is done", async () => {
  show(<Orders />);
  await open("Paid");
  expect(screen.queryByRole("button", { name: /^Remove the filter/u })).toBeNull();
  await press("Filter");
  await press("Sent");
  expect(screen.getByRole("button", { name: /^Remove the filter State/u })).toBeTruthy();

  await open("Refused");
  expect(screen.getByText("Nobody refused a parcel")).toBeTruthy();
  await type("Search", "Rohan");
  await settle(400);
  expect(screen.getByText("Nothing found")).toBeTruthy();
});

test("another view starts at its first page", async () => {
  show(<Orders />);
  await press("Next");
  expect(askedFor().cursor).toBe("after-d");
  await open("Late");
  expect(askedFor().cursor).toBeNull();
});

test("a view that is deleted gives way to another one, also if it was the first", async () => {
  show(<Orders />);
  await press("Actions for the list All");
  await press("Delete this list");
  await press("Delete it");
  expect(askedFor().view.id).toBe("paid");
});

test("nothing filled in can't be asked for together with a choice", async () => {
  show(<Orders />);
  await press("Filter");
  await press("Paid");
  await press("Sent");
  expect(askedFor().view.filters).toEqual({ state: { choices: ["paid", "sent"] } });
  await press("Nothing filled in");
  expect(askedFor().view.filters).toEqual({ state: { choices: [""] } });
  await press("Sent");
  expect(askedFor().view.filters).toEqual({ state: { choices: ["sent"] } });
});
