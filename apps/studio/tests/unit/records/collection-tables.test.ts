import { expect, it } from "vitest";

import { looksOf } from "../../../src/records/look.ts";

it("opens the first view and offers a single table in the declared position", () => {
  const board = { board: "status" };
  const calendar = { calendar: "due" };
  const table = { table: ["item", "due", "status"] };
  expect(looksOf({ views: [board, table, calendar] })).toEqual(["board", "table", "calendar"]);
  expect(looksOf({ views: ["table", board] })).toEqual(["table", "board"]);
  expect(looksOf({ views: [calendar, board] })).toEqual(["calendar", "board", "table"]);
});
