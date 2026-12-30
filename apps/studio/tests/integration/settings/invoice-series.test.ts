import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";

import type { Answer, Question } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

const country = {
  taxNumber: { name: "VAT", example: "GB123456789", isNeeded: false, neededForPayments: false },
  otherNumbers: [],
  legalForm: null,
  yearStarts: 1,
  keepsFor: 6,
  isKnown: true,
  numberLength: null,
  asksBuyersFor: null,
  hasSeveralCurrencies: false,
  invoiceFormat: "OLD",
  creditFormat: "CN",
} satisfies Answer<"invoices.country">;

const issuer = {
  id: "tea",
  legalName: "Tea shop",
  legalForm: "",
  place: {
    line1: "1 High Street",
    line2: "",
    city: "London",
    region: "",
    postcode: "W1A 1AA",
    country: "GB",
  },
  timeZone: "Europe/London",
  taxNumberName: "VAT",
  taxNumber: "",
  otherNumbers: [],
  footer: "",
  yearStarts: 1,
  keepsFor: 6,
  invoiceFormat: "OLD",
  creditFormat: "CN",
  width: 4,
  collects: [],
  isMain: true,
  revision: "original",
  since: 1,
  until: null,
  next: {
    invoice: { number: "OLD0042", count: 42, hasBegun: true },
    credit_note: { number: "CN0007", count: 7, hasBegun: true },
  },
} satisfies Answer<"invoices.issuers">["issuers"][number];

async function editSeries(
  preview: (input: Question<"invoices.preview">) => Promise<Response>,
  current = () => issuer,
) {
  let saved: Question<"invoices.save_issuer"> | undefined;
  renderStudio("settings/invoices/tea/edit", ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
      case "studio.open":
        return Response.json({ ok: { ...site, shop: null, invoices: true } });
      case "invoices.issuers":
        return Response.json({
          ok: { issuers: [current()], waiting: 0, mayHaveForgotten: true, toConfirm: [] },
        });
      case "invoices.country":
        return Response.json({ ok: country });
      case "invoices.preview":
        return input.issuer.invoiceFormat === "OLD" &&
          input.issuer.creditFormat === "CN" &&
          !input.issuer.footer
          ? numbers("OLD0042", "CN0007")
          : preview(input);
      case "invoices.save_issuer":
        if (input.expected?.next.invoice.number !== current().next.invoice.number)
          return Response.json({ refused: { code: "condition", message: "Numbers changed" } });
        saved = input;
        return Response.json({ ok: { id: "tea", revision: "edited" } });
      default:
        return Response.json({ ok: [] });
    }
  });
  await screen.findByText(/OLD0042.*CN0007/u, {}, { timeout: 4000 });
  return () => saved;
}

const numbers = (invoice: string, credit_note: string) =>
  Response.json({ ok: { html: "", invoice, credit_note } satisfies Answer<"invoices.preview"> });

const change = (name: string, value: string) =>
  fireEvent.input(screen.getByRole("textbox", { name }), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

it("asks for both current numbers when staff save before a new series preview arrives", async () => {
  const saved = await editSeries(async () => numbers("NEW0042", "CR0007"));
  change("Invoices begin with", "NEW");
  change("Credit notes begin with", "CR");
  save();
  const question = await screen.findByRole("alertdialog");
  expect(question.textContent).toContain("NEW0042");
  expect(question.textContent).toContain("CR0007");
  expect(question.textContent).toMatch(/backup/u);
  expect(saved()).toBeUndefined();
  fireEvent.click(within(question).getByRole("button", { name: "Use these numbers" }));
  await waitFor(() =>
    expect(saved()).toMatchObject({
      id: "tea",
      expected: { revision: "original", next: issuer.next },
      issuer: { invoiceFormat: "NEW", creditFormat: "CR" },
      next: { invoice: 42, credit_note: 7 },
    }),
  );
});

it("keeps the draft when credit numbering cannot be previewed and asks again on retry", async () => {
  let unavailable = true;
  const saved = await editSeries(async () =>
    unavailable
      ? Response.json({ refused: { code: "condition", message: "Preview unavailable" } })
      : numbers("OLD0042", "CR0007"),
  );
  change("Credit notes begin with", "CR");
  await waitFor(() => expect(screen.queryByText(/OLD0042.*CN0007/u)).toBeNull());
  save();
  await screen.findByText("Preview unavailable");
  expect(saved()).toBeUndefined();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  unavailable = false;
  save();
  const question = await screen.findByRole("alertdialog");
  expect(question.textContent).toContain("OLD0042");
  expect(question.textContent).toContain("CR0007");
  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(saved()).toBeUndefined();
  expect(screen.getByRole("textbox", { name: "Credit notes begin with" })).toHaveProperty(
    "value",
    "CR",
  );
});

it("drops a pending confirmation when staff change the draft before the preview returns", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const saved = await editSeries(async ({ issuer: draft }) => {
    if (draft.invoiceFormat === "NEW") {
      started.resolve();
      await release.promise;
      return numbers("NEW0042", "CN0007");
    }
    return numbers("FINAL0042", "CN0007");
  });
  change("Invoices begin with", "NEW");
  save();
  await started.promise;
  change("Invoices begin with", "FINAL");
  release.resolve();
  await screen.findByText(/FINAL0042.*CN0007/u);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(saved()).toBeUndefined();
  save();
  const question = await screen.findByRole("alertdialog");
  expect(question.textContent).toContain("FINAL0042");
  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it("requires the existing credit counter when staff start a new invoice series", async () => {
  const saved = await editSeries(async () => numbers("NEW0042", "CN0001"));
  change("Invoices begin with", "NEW");
  const counter = screen.getByRole("textbox", { name: "Next credit note" });
  fireEvent.focus(counter);
  fireEvent.input(counter, { target: { value: "" } });
  fireEvent.blur(counter);
  save();
  await waitFor(() => expect(document.activeElement).toBe(counter));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(saved()).toBeUndefined();
});

it("shows the counter change if a sale arrives during approval and keeps the new prefix", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  let current = issuer;
  const saved = await editSeries(
    async ({ next }) => numbers(next.invoice === 42 ? "NEW0042" : "NEW0043", "CN0007"),
    () => current,
  );
  const counter = screen.getByRole("textbox", { name: "Next invoice" });
  change("Invoices begin with", "NEW");
  save();
  const question = await screen.findByRole("alertdialog");
  expect(question.textContent).toContain("NEW0042");
  current = {
    ...issuer,
    next: { ...issuer.next, invoice: { number: "OLD0043", count: 43, hasBegun: true } },
  };
  vi.setSystemTime(Date.now() + 60_000);
  window.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(counter).toHaveProperty("value", "43"));
  fireEvent.click(within(question).getByRole("button", { name: "Use these numbers" }));
  const conflict = await screen.findByRole("dialog");
  expect(conflict.textContent).toContain("OLD0042");
  expect(conflict.textContent).toContain("OLD0043");
  expect(saved()).toBeUndefined();
  fireEvent.click(within(conflict).getByRole("button", { name: "Go on with my changes" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  save();
  const updated = await screen.findByRole("alertdialog");
  expect(updated.textContent).toContain("NEW0043");
  fireEvent.click(within(updated).getByRole("button", { name: "Use these numbers" }));
  await waitFor(() =>
    expect(saved()).toMatchObject({
      expected: { next: current.next },
      issuer: { invoiceFormat: "NEW" },
      next: { invoice: 43, credit_note: 7 },
    }),
  );
});

it("saves a footer without approval when the preview is unavailable", async () => {
  const saved = await editSeries(async () =>
    Response.json({ refused: { code: "condition", message: "Preview unavailable" } }),
  );
  change("Text at the end", "Thank you for visiting.");
  fireEvent.click(screen.getByRole("button", { name: "See an invoice" }));
  const paper = await screen.findByRole("dialog");
  await within(paper).findByText("Preview unavailable");
  fireEvent.click(within(paper).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  save();
  await waitFor(() => expect(saved()?.issuer.footer).toBe("Thank you for visiting."));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("keeps the example for a footer edit but hides it when the credit counter changes", async () => {
  const pending = Promise.withResolvers<void>();
  await editSeries(async ({ next }) => {
    await pending.promise;
    return numbers("OLD0042", next.credit_note === 7 ? "CN0007" : "CN0008");
  });
  change("Text at the end", "Thank you");
  expect(screen.getByText(/OLD0042.*CN0007/u)).toBeTruthy();
  change("Next credit note", "8");
  expect(screen.queryByText(/CN0007/u)).toBeNull();
  pending.resolve();
  await screen.findByText(/OLD0042.*CN0008/u);
});
