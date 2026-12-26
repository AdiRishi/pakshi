import { expect, it } from "vitest";

import { inObject } from "../../src/site-object.ts";

it.each(["first", "second"])("starts the %s test with an empty database", async () => {
  const ids = await inObject(({ sql }) => {
    sql.exec("CREATE TABLE submissions (id INTEGER PRIMARY KEY)");
    sql.exec("INSERT INTO submissions DEFAULT VALUES");
    return sql.exec("SELECT id FROM submissions").toArray();
  });
  expect(ids).toEqual([{ id: 1 }]);
});
