import { expect, it } from "vitest";

import { myTicket, requestKit } from "../../src/pickup";
import { local } from "../local";

it("keeps one ticket per browser when a visitor repeats a pickup request", async () => {
  const aya = await local.visitor();
  const lee = await local.visitor();
  expect(await aya.run(() => requestKit())).toMatchObject({ ok: true });
  const ticket = await aya.run(() => myTicket());
  expect.assert(ticket);
  expect(ticket.status).toBe("ready");
  expect(await lee.run(() => myTicket())).toBeNull();

  expect(await aya.run(() => requestKit())).toMatchObject({ ok: true });
  expect(await aya.run(() => myTicket())).toEqual(ticket);
  expect(await lee.run(() => requestKit())).toMatchObject({ ok: true });
  const other = await lee.run(() => myTicket());
  expect.assert(other);
  expect(other.status).toBe("ready");
  expect(other.reference).not.toBe(ticket.reference);
});
