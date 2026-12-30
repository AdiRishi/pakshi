import { wireMoney } from "@repo/definition/wire";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

type Invoice = Answer<"invoices.get">;
type Related = Invoice["related"][number];

const employer = {
  kind: "business",
  name: "Lagoon Textiles Ltd",
  place: {
    line1: "8 Royal Road",
    line2: "Suite 4",
    city: "Port Louis",
    region: "",
    postcode: "11328",
    country: "MU",
  },
  taxNumber: { name: "VAT", number: "20456789" },
  otherNumbers: [{ name: "BRN", number: "C07012345" }],
} as const;

const line = {
  source: "coat",
  title: "Field coat",
  detail: "",
  code: null,
  unit: null,
  quantity: 1,
  unitNet: 10000,
  discount: 0,
  net: 10000,
  taxes: [{ name: "VAT", rate: 200000, taxable: 10000, amount: 2000 }],
  gross: 12000,
  noTax: null,
};

const invoice: Invoice = {
  id: "first",
  kind: "invoice",
  number: "INV-0001",
  url: "https://tea.example.test/pakshi/invoices/first",
  source: "shop",
  sourceId: "order",
  sourceAttempt: null,
  issuerId: "tea",
  isArchived: true,
  isReady: true,
  isRegistering: false,
  isLate: false,
  isReplaced: false,
  keepUntil: "2032-12-30",
  fiscalisation: null,
  registration: null,
  place: "United Kingdom",
  html: "",
  related: [],
  document: {
    kind: "invoice",
    number: "INV-0001",
    issuedOn: "2026-12-30",
    suppliedOn: "2026-12-30",
    currency: "GBP",
    language: "en",
    seller: {
      legalName: "Tea Shop Ltd",
      legalForm: "",
      place: {
        line1: "4 Mill Street",
        line2: "",
        city: "Leeds",
        region: "",
        postcode: "LS1 4AB",
        country: "GB",
      },
      taxNumberName: "VAT",
      taxNumber: "GB123456789",
      otherNumbers: [],
      footer: "",
    },
    buyer: employer,
    place: { country: "GB", region: "" },
    corrects: [],
    lines: [line],
    net: 10000,
    taxes: line.taxes,
    gross: 12000,
  },
};

const other = (kind: Related["kind"], number: string, corrects: string[], gross: number) =>
  ({
    id: number,
    kind,
    number,
    url: `https://tea.example.test/pakshi/invoices/${number}`,
    isReady: true,
    isArchived: true,
    fiscalStatus: null,
    issuedOn: "2026-12-31",
    issuer: "Tea Shop Ltd",
    buyer: employer.name,
    corrects,
    isLate: false,
    net: wireMoney((gross / 6) * 5, "GBP"),
    gross: wireMoney(gross, "GBP"),
  }) satisfies Related;

interface Opened {
  documents: readonly Invoice[];
  can?: (typeof member.permissions)[number];
  language?: "en" | "fr";
  correct?: (input: Question<"orders.correct_invoice">) => Response;
}

/** Studio on the page of the first invoice. The list can change while it is open. */
async function open({ documents, can = "orders.edit", language = "en", correct }: Opened) {
  renderStudio(`payments/invoices/${documents[0]?.id}`, ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({
          ok: { ...member, language, permissions: ["payments.read", can] },
        });
      case "studio.open":
        return Response.json({ ok: { ...site, payments: true, invoices: true } });
      case "invoices.get":
        return Response.json({ ok: documents.find(({ id }) => id === input.id) });
      case "orders.correct_invoice":
        return correct?.(input) ?? Response.error();
      default:
        return Response.json({ refused: { code: "not_found", message: call } });
    }
  });
  fireEvent.click(
    await screen.findByRole("button", {
      name: language === "fr" ? "Autres actions" : "More actions",
    }),
  );
  await screen.findByRole("menuitem", { name: language === "fr" ? /copie/u : /buyer's copy/u });
}

const action = () => screen.queryByRole("menuitem", { name: /^(?:Correct it|La corriger)$/u });

const type = (name: string | RegExp, value: string) =>
  fireEvent.input(screen.getByRole("textbox", { name }), { target: { value } });

async function choose(country: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Country" }));
  fireEvent.click(await screen.findByRole("option", { name: country }));
}

it.each([
  ["an order editor on a Shop invoice", invoice, "orders.edit", true],
  ["a payment recorder on a Shop invoice", invoice, "payments.record", false],
  [
    "a payment recorder on a Payments invoice",
    { ...invoice, source: "payments" },
    "payments.record",
    true,
  ],
  [
    "an order editor on a Payments invoice",
    { ...invoice, source: "payments" },
    "orders.edit",
    false,
  ],
  [
    "an order editor once everything is credited",
    { ...invoice, related: [other("credit_note", "CN-0001", ["INV-0001"], 12000)] },
    "orders.edit",
    false,
  ],
] as const)("offers a correction to %s only when it can work", async (_, shown, can, offered) => {
  await open({ documents: [shown], can });
  expect(action() !== null).toBe(offered);
});

it("counts only its own lines of a credit note that covers two invoices", async () => {
  const note = other("credit_note", "CN-0001", ["INV-0001", "INV-0002"], 12600);
  const credited = {
    ...invoice,
    id: note.id,
    document: {
      ...invoice.document,
      lines: [
        { ...line, invoice: "INV-0001", gross: 600 },
        { ...line, invoice: "INV-0002", gross: 12000 },
      ],
    },
  };
  await open({ documents: [{ ...invoice, related: [note] }, credited] });
  await screen.findByText("£6.00 is credited, and £114.00 of this invoice still counts.");
  expect(action()).not.toBeNull();
});

it("keeps the saved address and registrations when staff choose a wrong country and go back", async () => {
  const sent = Promise.withResolvers<Question<"orders.correct_invoice">>();
  await open({
    documents: [invoice],
    correct: (input) => {
      sent.resolve(input);
      return Response.json({ refused: { code: "condition", message: "Later" } });
    },
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Correct it" }));
  await screen.findByDisplayValue("Port Louis");
  await choose("France");
  expect(await screen.findByRole("textbox", { name: "SIREN" })).toHaveProperty("value", "");
  expect(screen.queryByRole("textbox", { name: "BRN" })).toBeNull();
  await choose("Mauritius");
  await screen.findByDisplayValue("Port Louis");
  type("VAT", "20456790");
  type("What was wrong?", " Wrong VAT number ");
  fireEvent.click(screen.getByRole("button", { name: "Issue the new invoice" }));
  expect(await sent.promise).toMatchObject({
    id: "order",
    number: "INV-0001",
    reason: "Wrong VAT number",
    buyer: { ...employer, taxNumber: { name: "VAT", number: "20456790" } },
  });
});

it("leads to the replacement, not a later invoice of the order, when a colleague was faster", async () => {
  const documents = [invoice];
  await open({
    documents,
    correct: () => {
      documents[0] = {
        ...invoice,
        isReplaced: true,
        related: [
          other("credit_note", "CN-0001", ["INV-0001"], 12000),
          other("invoice", "INV-0002", ["INV-0001", "CN-0001"], 12000),
          other("invoice", "INV-0003", [], 1200),
        ],
      };
      return Response.json({ refused: { code: "condition", message: "Nothing is left" } });
    },
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Correct it" }));
  await screen.findByDisplayValue("Port Louis");
  type("VAT", "20456790");
  type("What was wrong?", "Wrong VAT number");
  fireEvent.click(screen.getByRole("button", { name: "Issue the new invoice" }));
  const dialog = await screen.findByRole("dialog", { name: "INV-0001 has already been corrected" });
  expect(within(dialog).getByRole("link").getAttribute("href")).toBe(
    "/studio/payments/invoices/INV-0002",
  );
});

it("says in French which registration doesn't fit the address before it sends anything", async () => {
  let calls = 0;
  const place = { ...employer.place, city: "Jaipur", region: "RJ", postcode: "302001" };
  const buyer = {
    ...employer,
    place: { ...place, country: "IN" },
    taxNumber: { name: "GSTIN", number: "08AAPFR1234C1Z5" },
    otherNumbers: [],
  };
  await open({
    documents: [{ ...invoice, document: { ...invoice.document, buyer } }],
    language: "fr",
    correct: () => {
      calls += 1;
      return Response.error();
    },
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "La corriger" }));
  await screen.findByDisplayValue("Jaipur");
  const field = screen.getByRole("textbox", { name: "GSTIN" });
  type("GSTIN", "27AAPFR1234C1Z5");
  type("Qu'est-ce qui n'était pas juste ?", "Mauvais numéro");
  fireEvent.click(screen.getByRole("button", { name: "Émettre la nouvelle facture" }));
  await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"));
  expect(screen.getByRole("dialog").textContent).toContain("d'une autre région que l'adresse");
  expect(calls).toBe(0);
});
