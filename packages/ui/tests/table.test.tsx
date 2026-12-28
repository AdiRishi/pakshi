import {
  DataTable,
  openView,
  pageAgent,
  useCursorPages,
  type ListView,
  type SavedView,
  type Selected,
} from "@repo/ui";
import { fireEvent, screen } from "@testing-library/react";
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
  pending = false,
}: {
  onSelected?: (selected: Selected) => void;
  total?: number;
  seen?: string;
  pending?: boolean;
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
        isLoading={pending && cursor !== null}
        pages={pages("after-d")}
        empty={{ title: "No orders yet" }}
      />
    </>
  );
}

const askedFor = (): { view: ListView; cursor: string | null } =>
  JSON.parse(screen.getByLabelText("Asked for").textContent);

const open = async (name: string) => {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${name}`, "u") }));
  await settle();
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
  await open("All");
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

test("changing views discards the previous cursor, even on returning to that view", async () => {
  show(<Orders />);
  await press("Next");
  expect(askedFor().cursor).toBe("after-d");
  await open("Late");
  expect(askedFor().cursor).toBeNull();
  await open("All");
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

test("a pending page cannot reuse the previous response's next cursor", async () => {
  show(<Orders pending />);
  await press("Next");
  await press("Next");
  await press("Previous");
  expect(askedFor().cursor).toBeNull();
});

test("a read-only list offers the agent the row link without bulk actions", async () => {
  show(
    <DataTable
      label="Orders"
      rows={rows}
      title={{
        name: "name",
        label: "Order",
        textOf: ({ name }) => name,
        linkTo: ({ id, name }) => <a href={`#${id}`}>{name}</a>,
      }}
      columns={[]}
      view={openView(all)}
      views={[all]}
      onView={() => {}}
      empty={{ title: "No orders" }}
    />,
  );
  const table = pageAgent()
    .snapshot()
    .find(({ component, offPage }) => component === "data-table" && !offPage);
  expect(table?.actions).toEqual(["openRow"]);
});

test("the column picker and the rows use the saved order within the current role", async () => {
  function Dispatch() {
    const [view, onView] = useState<ListView>({
      ...openView(all),
      columns: ["town", "amount", "town", "state"],
    });
    return (
      <>
        <output aria-label="Saved columns">{view.columns?.join(",")}</output>
        <DataTable
          label="Orders"
          rows={[{ id: "a", town: "Bath", state: "Sent", courier: "Post" }]}
          title={{ name: "id", label: "Order", textOf: ({ id }) => id }}
          columns={[
            { name: "state", label: "State", cell: ({ state }) => state },
            { name: "town", label: "Town", cell: ({ town }) => town },
            { name: "courier", label: "Courier", isExtra: true, cell: ({ courier }) => courier },
          ]}
          view={view}
          views={[all]}
          onView={onView}
          empty={{ title: "No orders" }}
        />
      </>
    );
  }
  show(<Dispatch />);
  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
    "Order",
    "Town",
    "State",
  ]);
  await press("Columns");
  await press("Courier");
  expect(screen.getByLabelText("Saved columns").textContent).toBe("town,state,courier");
  expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
    "Bath",
    "Sent",
    "Post",
  ]);
});

test("sorting starts over without losing the range chosen with the keyboard", async () => {
  const given: Selected[] = [];
  show(<Orders onSelected={(selected) => given.push(selected)} />);
  await press("Next");
  const first = screen.getByRole("checkbox", { name: "Select Order A" });
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown", shiftKey: true });
  expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: "Select Order B" }));
  await press("Order");
  await press("Order");
  expect(askedFor()).toMatchObject({
    cursor: null,
    view: { sort: { by: "name", isDescending: true } },
  });
  expect(screen.getByRole("columnheader", { name: "Order" }).ariaSort).toBe("descending");
  await press("Send");
  expect(given.at(-1)?.selection).toEqual({ kind: "rows", ids: ["a", "b"] });
});

test("returning to tiles keeps each file's reviewed revision when the selection grows", async () => {
  const given: Selected[] = [];
  function Library() {
    const [step, setStep] = useState<"list" | "detail" | "back">("list");
    if (step === "detail") return <button onClick={() => setStep("back")}>Back</button>;
    return (
      <>
        <button onClick={() => setStep("detail")}>Details</button>
        <DataTable
          label="Files"
          rows={[
            { id: "a", name: "Tea", revision: step === "list" ? 3 : 4 },
            { id: "b", name: "Cup", revision: 2 },
          ]}
          revisionOf={({ revision }) => revision}
          chosenIn="files"
          title={{ name: "name", label: "File", textOf: ({ name }) => name }}
          columns={[]}
          tile={{
            medium: ({ id, name }) => ({ id, name, kind: "image", url: `/${id}.png` }),
            detail: ({ revision }) => `Revision ${revision}`,
          }}
          view={openView(all)}
          views={[all]}
          onView={() => {}}
          bulkActions={(selected) => [
            { label: "Archive", onAction: () => void given.push(selected) },
          ]}
          empty={{ title: "No files" }}
        />
      </>
    );
  }
  show(<Library />);
  await press("Select Tea");
  await press("Details");
  await press("Back");
  expect(screen.getByRole("checkbox", { name: "Select Tea" }).ariaChecked).toBe("true");
  await press("Select Cup");
  await press("Archive");
  expect(given.at(-1)?.revisions).toEqual(
    new Map([
      ["a", 3],
      ["b", 2],
    ]),
  );
});
