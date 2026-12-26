import { expect, it } from "vitest";

import { modules } from "../../src/modules.ts";

const table = /^\s*(?:CREATE (?:VIRTUAL )?TABLE|ALTER TABLE)\s+(\w+)/u;
const addsFreely =
  /^\s*(?:CREATE (?:VIRTUAL )?TABLE|CREATE INDEX|CREATE TRIGGER|ALTER TABLE \w+ ADD|INSERT|UPDATE)\b/u;
/** They can refuse what an older Runtime writes, so they may only be there from the beginning. */
const restricts = /^\s*CREATE (?:UNIQUE INDEX|TRIGGER(?=[\s\S]*\bRAISE\b))\b[\s\S]*?\bON\s+(\w+)/u;

it("only adds to the tables that an older Runtime works with", () => {
  const harmful = modules.flatMap(({ id, migrations }) =>
    migrations.flatMap((statements, index) => {
      const made = statements.flatMap((statement) => table.exec(statement)?.[1] ?? []);
      return statements
        .filter((statement) => {
          const restricted = restricts.exec(statement)?.[1];
          return restricted === undefined
            ? !addsFreely.test(statement)
            : !made.includes(restricted);
        })
        .map((statement) => `${id} ${index + 1}: ${statement}`);
    }),
  );
  expect(harmful).toEqual([]);
});
