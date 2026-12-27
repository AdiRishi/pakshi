import { connect } from "@pakshi/module/added";
import { contract } from "@pakshi/module/contract";
import { accounts } from "@pakshi/module/contracts";
import { answerTo, defineModule } from "@pakshi/module/runtime";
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

it("lets two modules answer the same hook and one module answer different hooks", () => {
  const admissions = contract("school-admissions", { operations: {} });
  const claimed = answerTo(accounts, "claimed", () => Effect.void);
  const bookingModule = defineModule(bookings, { ...parts, answers: [seats, claimed] });
  const admissionsModule = defineModule(admissions, { ...parts, answers: [waitlist] });
  expect(() => connect([bookingModule, admissionsModule])).not.toThrow();
});
