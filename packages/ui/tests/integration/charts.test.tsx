import { LineChart } from "@repo/ui";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { press, show } from "./show.tsx";

const visits = () =>
  show(
    <LineChart
      title="Visits"
      names={{ value: "This week", before: "Last week" }}
      points={[
        { label: "Mon", value: 0, before: 3 },
        { label: "Tue", value: null, before: 5 },
        { label: "Wed", value: 1200, before: null },
      ]}
      format={(value) => value.toLocaleString("en-GB")}
    />,
  );

test("the arrow keys read every day, and tell a day without data from a quiet one", () => {
  visits();
  const chart = screen.getByRole("img", { name: "Visits" });
  const figure = within(screen.getByRole("figure"));
  act(() => chart.focus());
  const read = (key: string) => {
    fireEvent.keyDown(chart, { key });
    return figure.getByRole("status").getAttribute("aria-label")?.split("\n");
  };
  expect(read("Home")).toEqual(["Mon", "This week: 0", "Last week: 3"]);
  expect(read("ArrowRight")).toEqual(["Tue", "This week: No data", "Last week: 5"]);
  expect(read("ArrowRight")).toEqual(["Wed", "This week: 1,200", "Last week: No data"]);
});

test("the numbers of a chart say where there is no data", async () => {
  visits();
  await press("Show the numbers");
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows.map((row) => [...row.children].map(({ textContent }) => textContent))).toEqual([
    ["Mon", "0", "3"],
    ["Tue", "No data", "5"],
    ["Wed", "1,200", "No data"],
  ]);
});
