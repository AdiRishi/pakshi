import { connect } from "@pakshi/module/added";
import { contract } from "@pakshi/module/contract";
import { accounts } from "@pakshi/module/contracts";
import { answerTo, defineModule } from "@pakshi/module/runtime";
import { adopt } from "@repo/kernel";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

const bookings = contract("school-bookings", { operations: {} });
const parts = { migrations: [], handlers: {} };
const seats = answerTo(accounts, "opens", () =>
  Effect.succeed([{ label: "Booked seats", needs: "orders.read" as const }]),
);
const waitlist = answerTo(accounts, "opens", () =>
  Effect.succeed([{ label: "Waiting list", needs: "orders.read" as const }]),
);

it("names the module and hook when a module answers the same hook twice", () => {
  expect(() => connect([defineModule(bookings, { ...parts, answers: [seats, waitlist] })])).toThrow(
    /school-bookings.*accounts\.opens/u,
  );
});

it("installs no modules if the build uses an incompatible protocol", () => {
  const added = connect([defineModule(bookings, parts)]);
  const { modules, fault } = adopt({ ...added, protocol: added.protocol + 1 }, []);
  expect(modules).toEqual([]);
  expect(fault).toContain("@pakshi/module");
});
