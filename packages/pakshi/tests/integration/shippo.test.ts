import { partialDeepStrictEqual } from "node:assert/strict";

import type { CourierQuestion } from "@repo/definition/wire";
import { defineSite } from "pakshi";
import { shippo } from "pakshi/couriers";
import { expect, it } from "vitest";

import { withService } from "../support/service.ts";
import { openSite } from "../support/site-worker.ts";

const from = {
  name: "Mill Street",
  email: "office@millstreet.example",
  phone: "01539 555123",
  line1: "12 Mill Street",
  line2: "",
  city: "Kendal",
  postcode: "LA9 4AB",
  region: "",
  country: "GB",
};
const parcel = {
  from,
  to: { ...from, name: "Asha Verma", line1: "1 Mill Street", city: "Leeds", postcode: "LS1 1AA" },
  box: { length: 30, width: 20, height: 10 },
  grams: 650,
};
const booking = { id: "parcel-1", offer: "rate-1", reference: null };
const bought = { ...booking, reference: "tx-1" };
const label = "https://labels.example/tx-1.pdf";
const token = "shippo_live_sample";

// https://docs.goshippo.com/spec/shippoapi/public-api.yaml, version 2018-02-08
function openPost() {
  const site = defineSite({
    name: "Mill Street",
    data: {},
    timeZone: "Europe/London",
    languages: ["en-GB"],
    email: { from: from.email },
    payments: { currencies: { GBP: "stripe" } },
    shop: { deliverTo: ["GB"], couriers: [shippo()] },
  });
  const { handle } = openSite(site);
  const transaction = {
    object_id: "tx-1",
    rate: "rate-1",
    metadata: "Pakshi parcel-1",
    status: "SUCCESS",
    tracking_number: "AB1",
    label_url: label,
    tracking_url_provider: "https://post.example/track/AB1",
  };
  const account = {
    refund: "SUCCESS",
    status: "TRANSIT",
    loseReply: false,
    price: { amount: "4.20", currency: "GBP" },
  };
  const accepted: (typeof transaction)[] = [];
  const receive = async (request: Request) => {
    const { url } = request;
    const { origin, pathname, search } = new URL(url);
    expect(origin).toBe("https://api.goshippo.com");
    expect(request.headers.get("Shippo-API-Version")).toBe("2018-02-08");
    if (request.headers.get("Authorization") !== "ShippoToken shippo_live_sample")
      return Response.json({ detail: "Invalid token" }, { status: 401 });
    switch (`${request.method} ${pathname}${search}`) {
      case "GET /carrier_accounts/?results=1":
        return Response.json({ results: [{ carrier: "royal_mail" }] });
      case "POST /shipments/":
        partialDeepStrictEqual(await request.json(), {
          address_from: { street1: "12 Mill Street", zip: "LA9 4AB", country: "GB" },
          address_to: {
            name: "Asha Verma",
            street1: "1 Mill Street",
            zip: "LS1 1AA",
            city: "Leeds",
          },
          parcels: [
            {
              length: "30",
              width: "20",
              height: "10",
              distance_unit: "cm",
              weight: "650",
              mass_unit: "g",
            },
          ],
          async: false,
        });
        return Response.json(
          {
            rates: [
              {
                object_id: "rate-1",
                ...account.price,
                provider: "Royal Mail",
                servicelevel: { name: "Tracked 48" },
                estimated_days: 2,
                test: false,
              },
              {
                object_id: "test",
                test: true,
                amount: "0.00",
                currency: "GBP",
                provider: "Trial",
                servicelevel: { name: "Trial" },
              },
            ],
          },
          { status: 201 },
        );
      case "POST /transactions/":
        partialDeepStrictEqual(await request.json(), {
          rate: "rate-1",
          metadata: "Pakshi parcel-1",
          label_file_type: "PDF_4x6",
          async: false,
        });
        accepted.push({ ...transaction, status: account.loseReply ? "QUEUED" : "SUCCESS" });
        if (account.loseReply) throw new TypeError("Reply lost after booking");
        return Response.json(transaction, { status: 201 });
      case "GET /transactions/?rate=rate-1":
        return Response.json({ results: accepted, previous: null, next: null });
      case "GET /transactions/tx-1":
        return Response.json({ ...transaction, label_url: label + "?renewed" });
      case "POST /refunds/":
        partialDeepStrictEqual(await request.json(), { transaction: "tx-1", async: false });
        return Response.json(
          { object_id: "refund-1", transaction: "tx-1", status: account.refund },
          { status: 201 },
        );
      case "GET /rates/rate-1":
        return Response.json({ carrier_account: "mail-1" });
      case "GET /carrier_accounts/mail-1":
        return Response.json({ carrier: "royal_mail" });
      case "GET /tracks/royal_mail/AB1":
        return Response.json({
          tracking_status: {
            status: account.status,
            status_date: "2026-12-20T10:00:00Z",
            object_updated: "2026-12-20T12:00:00Z",
          },
        });
      default:
        throw new Error(`Unexpected request: ${url}`);
    }
  };
  return {
    account,
    ask: (question: CourierQuestion, key = token) =>
      withService(receive, () =>
        handle("provider:courier.shippo", { question, secrets: { SHIPPO_TOKEN: key } }),
      ),
  };
}

it("refuses a test key before requesting prices or buying a label", async () => {
  const { ask } = openPost();
  const key = "shippo_test_sample";
  expect(await ask({ ask: "check", about: null }, key)).toEqual({ ok: "test" });
  for (const answer of [
    await ask({ ask: "offers", about: parcel }, key),
    await ask({ ask: "book", about: booking }, key),
  ])
    expect(answer).toMatchObject({ ok: { refused: expect.stringContaining("live key") } });
});

it("offers only live rates and buys a 4 by 6 label for the quoted parcel", async () => {
  const { ask } = openPost();
  expect(await ask({ ask: "check", about: null })).toEqual({ ok: "ready" });
  expect(await ask({ ask: "check", about: null }, "wrong")).toEqual({ ok: "refused" });
  expect(await ask({ ask: "offers", about: parcel })).toMatchObject({
    ok: [{ id: "rate-1", price: { minorUnits: 420, currency: "GBP" }, days: 2 }],
  });
  const answer = {
    ok: {
      reference: "tx-1",
      state: "booked",
      tracking: "AB1",
      trackingUrl: "https://post.example/track/AB1",
      label,
    },
  };
  expect(await ask({ ask: "book", about: booking })).toEqual(answer);
});

it("reads a price in the decimals of its currency, and none from a text that is no number", async () => {
  const { ask, account } = openPost();
  const offered = async (amount: string, currency: string) => {
    account.price = { amount, currency };
    return await ask({ ask: "offers", about: parcel });
  };
  expect(await offered("12.3455", "KWD")).toMatchObject({
    ok: [{ price: { minorUnits: 12_346, currency: "KWD" } }],
  });
  expect(await offered("500.00", "JPY")).toMatchObject({ ok: [{ price: { minorUnits: 500 } }] });
  // As a number it would be one penny more.
  expect(await offered("70368744177664.014", "GBP")).toMatchObject({
    ok: [{ price: { minorUnits: 7_036_874_417_766_401 } }],
  });
  for (const wrong of ["", "1,250.00", "1e3", "90071992547409.92"])
    expect(await offered(wrong, "GBP")).toHaveProperty("failed");
});

it("recovers a lost booking reply by offer and waits until the label is ready", async () => {
  const { ask, account } = openPost();
  account.loseReply = true;
  expect(await ask({ ask: "book", about: booking })).toHaveProperty("failed");
  expect(await ask({ ask: "look", about: booking })).toEqual({
    ok: { state: "processing", reference: "tx-1" },
  });
  expect(await ask({ ask: "look", about: bought })).toMatchObject({
    ok: { state: "booked", tracking: "AB1", label: label + "?renewed" },
  });
});

it("uses a tracking notice only for its number and treats RETURNED as on the way back", async () => {
  const { ask, account } = openPost();
  const body = JSON.stringify({
    event: "track_updated",
    data: { tracking_number: "AB1", tracking_status: { status: "DELIVERED" } },
  });
  expect(await ask({ ask: "readNotice", about: { headers: [], body } })).toEqual({
    ok: { tracking: "AB1" },
  });
  const follow = () => ask({ ask: "follow", about: { ...bought, tracking: "AB1" } });
  expect(await follow()).toEqual({ ok: { state: "sent", at: "2026-12-20T10:00:00.000Z" } });
  account.status = "RETURNED";
  expect(await follow()).toMatchObject({ ok: { state: "refused" } });
});

it("distinguishes an accepted refund from a rejected one", async () => {
  const { ask, account } = openPost();
  account.refund = "QUEUED";
  expect(await ask({ ask: "cancel", about: bought })).toEqual({ ok: "processing" });
  account.refund = "ERROR";
  expect(await ask({ ask: "cancel", about: bought })).toMatchObject({
    ok: { refused: expect.stringContaining("Shippo") },
  });
  account.refund = "SUCCESS";
  expect(await ask({ ask: "cancel", about: bought })).toEqual({ ok: null });
});
