import { StaffMoney } from "@repo/definition/schema";
import { contract, hook, listing, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Buyer, Document, DocumentLine, Kind, SupplyPlace } from "./document.ts";
import { Issuer, IssuerForm } from "./issuer.ts";

export type { Document, DocumentLine, Kind, WhyNoTax } from "./document.ts";
export type { Issuer, IssuerForm } from "./issuer.ts";

const settings = { staff: { can: "settings.edit" } } as const;
const reading = { staff: { can: "payments.read" } } as const;
const byModules = { modules: true } as const;

/** What a document is about, by the name of a module and its own ID. */
const source = { source: Schema.String, sourceId: Schema.String };

const Named = Schema.Struct({
  id: Schema.String,
  kind: Kind,
  number: Schema.String,
  /** Its page, for whoever has the address. */
  url: Schema.String,
});
export type Named = typeof Named.Type;

const Listed = Schema.Struct({
  ...Named.fields,
  issuedOn: Schema.String,
  /** The legal name of the issuer. */
  issuer: Schema.String,
  buyer: Schema.String,
  net: StaffMoney,
  gross: StaffMoney,
});

const NextNumber = Schema.Struct({
  /** Such as "RJ/26-27/I00042". */
  number: Schema.String,
  count: Schema.Int,
  /** Pakshi has given some of them, so they go on by themselves. */
  hasBegun: Schema.Boolean,
});

/**
 * To go on with the numbers of another program. It counts only before Pakshi has issued one of them,
 * and `null` leaves them as they are.
 */
const ChosenNext = Schema.Struct({
  invoice: Schema.NullOr(Schema.Int),
  credit_note: Schema.NullOr(Schema.Int),
});

/** What somebody can narrow the list by. `null` for all. */
export const narrowing = {
  kind: Schema.NullOr(Kind),
  /** The ID of an issuer. */
  issuer: Schema.NullOr(Schema.String),
  /** The first and the last day of issue, both included, or the tax year of today. */
  days: Schema.NullOr(
    Schema.Union([
      Schema.Literal("tax_year"),
      Schema.Tuple([Schema.NullOr(Schema.String), Schema.NullOr(Schema.String)]),
    ]),
  ),
};

/** What an authority gave for a document. */
export const Registration = Schema.Struct({
  /** Such as India's invoice reference number. */
  number: Schema.String,
  /** What stands in the square code on the document. */
  code: Schema.String,
});
export type Registration = typeof Registration.Type;

export const invoices = contract("invoices", {
  operations: {
    issue: operation({
      says: "Issues an invoice or a credit note, with the next number of its series.",
      input: {
        /** Of all with this name, only the first is issued. Start it with the name of your module. */
        once: Schema.String,
        kind: Kind,
        ...source,
        /** `null` for the main one, or for whoever issued what a credit note takes back. */
        issuer: Schema.NullOr(Schema.String),
        currency: Schema.String,
        language: Schema.String,
        buyer: Buyer,
        /** `null` for where the issuer is. */
        place: Schema.NullOr(SupplyPlace),
        suppliedOn: Schema.String,
        /**
         * `back` is for a credit note of a seller that keeps no books of its lines: so much money of
         * whatever its invoices still say.
         */
        lines: Schema.Union([
          Schema.NonEmptyArray(DocumentLine),
          Schema.Struct({ back: Schema.Int }),
        ]),
      },
      /** `null` if it can't have a number yet. It is issued as soon as it can. */
      output: Schema.NullOr(Named),
      who: byModules,
    }),
    about: operation({
      says: "The invoices and credit notes about one thing, the oldest first.",
      input: source,
      output: Schema.Array(Named),
      who: reading,
      reads: true,
    }),
    attach: operation({
      says: "The document that was issued under a name, with its PDF for an email.",
      input: { once: Schema.String },
      /** `null` if it still waits for its number. */
      output: Schema.NullOr(
        Schema.Struct({
          ...Named.fields,
          /** `null` if nobody can make it now, or the buyer can't have it yet. The page says so. */
          file: Schema.NullOr(
            Schema.Struct({ name: Schema.String, type: Schema.String, key: Schema.String }),
          ),
        }),
      ),
      who: byModules,
      waits: true,
    }),
    registered: operation({
      says: "Writes down what an authority gave for a document. The buyer can have it from then on.",
      input: { id: Schema.String, ...Registration.fields },
      output: Schema.Void,
      who: byModules,
    }),

    issuers: operation({
      says: "Who issues invoices, with their numbers and where each collects tax.",
      input: {},
      output: Schema.Struct({
        issuers: Schema.Array(
          Schema.Struct({
            ...Issuer.fields,
            next: Schema.Struct({ invoice: NextNumber, credit_note: NextNumber }),
          }),
        ),
        /** How many documents wait until somebody issues them. */
        waiting: Schema.Int,
      }),
      who: settings,
      reads: true,
    }),
    country: operation({
      says: "What the law of a country asks of an issuer there, to begin a form with.",
      input: { country: Schema.String },
      output: Schema.Struct({
        taxNumber: Schema.Struct({ name: Schema.String, example: Schema.NullOr(Schema.String) }),
        otherNumbers: Schema.Array(Schema.Struct({ name: Schema.String, example: Schema.String })),
        yearStarts: Schema.Int,
        keepsFor: Schema.Int,
        /** Whether Pakshi knows the law there. Otherwise it is what most countries ask for. */
        isKnown: Schema.Boolean,
        /** The most characters that a number can have, or `null` if nobody says so. */
        numberLength: Schema.NullOr(Schema.Int),
        /** Numbers that nobody uses on this site yet. */
        invoiceFormat: Schema.String,
        creditFormat: Schema.String,
      }),
      who: settings,
      reads: true,
    }),
    preview: operation({
      says: "How an invoice of an issuer looks, before anybody saves it.",
      input: { issuer: IssuerForm, next: ChosenNext },
      output: Schema.Struct({
        /** A whole page. Show it in a frame of its own, without scripts. */
        html: Schema.String,
        /** The numbers that come next. */
        invoice: Schema.String,
        credit_note: Schema.String,
      }),
      who: settings,
      reads: true,
    }),
    save_issuer: operation({
      says: "Adds or changes who issues invoices. Documents that exist stay as they are.",
      input: {
        /** `null` for a new one. */
        id: Schema.NullOr(Schema.String),
        issuer: IssuerForm,
        next: ChosenNext,
      },
      output: Schema.Struct({ id: Schema.String }),
      who: settings,
      thing: "issuer",
    }),
    remove_issuer: operation({
      says: "Takes away who issues invoices. Their documents stay.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: settings,
      thing: "issuer",
    }),

    list: operation({
      says: "Invoices and credit notes, the newest first.",
      input: { ...listing, ...narrowing },
      output: Schema.Struct({
        ...pageOf(Listed),
        /** Everybody who has issued some, to narrow the list by. */
        issuers: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
      }),
      who: reading,
      reads: true,
    }),
    get: operation({
      says: "One invoice or credit note, as it was issued.",
      input: { id: Schema.String },
      output: Schema.Struct({
        ...Named.fields,
        ...source,
        document: Document,
        /** Where the tax is due, in words such as "Rajasthan, India". */
        place: Schema.String,
        /** The same as its page shows it. Show it in a frame of its own, without scripts. */
        html: Schema.String,
        /** `null` if nobody registers documents, or until it is done. */
        registration: Schema.NullOr(Registration),
        /** Somebody registers it first, so the buyer can't open it yet. */
        isRegistering: Schema.Boolean,
        /** The others about the same thing, such as its credit notes. */
        related: Schema.Array(Listed),
      }),
      who: reading,
      reads: true,
    }),
    download: operation({
      says: "Makes the address of a ZIP file with the PDFs of up to 1,000 documents.",
      input: {
        chosen: Schema.Union([
          Schema.Struct({ ids: Schema.NonEmptyArray(Schema.String) }),
          /** Everything that the list finds, except a few. */
          Schema.Struct({
            search: listing.search,
            ...narrowing,
            except: Schema.Array(Schema.String),
          }),
        ]),
      },
      /** It works for an hour. */
      output: Schema.Struct({ url: Schema.String }),
      who: reading,
      log: "download",
      thing: "documents",
    }),
  },
  hooks: {
    /**
     * Save a job here and do the rest in it. Say that you register the document if the buyer may not
     * have it before an authority has, and ask for `registered` when that is done.
     */
    issued: hook({
      says: "An invoice or a credit note was issued.",
      input: { id: Schema.String, issuer: Schema.String, ...source, document: Document },
      output: Schema.Struct({ registers: Schema.Boolean }),
    }),
  },
});
