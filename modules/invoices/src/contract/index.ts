import { StaffMoney } from "@repo/definition/schema";
import { contract, hook, listing, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Buyer, Document, DocumentLine, Kind, Sale, Seller, SupplyPlace } from "./document.ts";
import { Issuer, IssuerForm } from "./issuer.ts";

export {
  AppliedRate,
  BusinessBuyer,
  Buyer,
  Cheaper,
  Collects,
  type Document,
  DocumentLine,
  type Kind,
  Seller,
  SupplyPlace,
  WhyNoTax,
} from "./document.ts";
export { type Issuer, type IssuerForm } from "./issuer.ts";

const settings = { business: true, staff: { can: "settings.edit" } } as const;
const reading = { business: true, staff: { can: "payments.read" } } as const;
const byModules = { modules: true } as const;

/** What a document is about, by the name of a module and its own ID. */
const source = { source: Schema.String, sourceId: Schema.String };

export const Named = Schema.Struct({
  id: Schema.String,
  kind: Kind,
  number: Schema.String,
  /** Its page, for whoever has the address. */
  url: Schema.String,
});
export type Named = typeof Named.Type;

export const FiscalStatus = Schema.Literals(["pending", "unknown", "accepted", "rejected"]);

const Listed = Schema.Struct({
  ...Named.fields,
  isReady: Schema.Boolean,
  isArchived: Schema.Boolean,
  fiscalStatus: Schema.NullOr(FiscalStatus),
  issuedOn: Schema.String,
  /** The legal name of the issuer. */
  issuer: Schema.String,
  buyer: Schema.String,
  /** The numbers of the invoices that it takes back or replaces. */
  corrects: Schema.Array(Schema.String),
  /** The receipt went out without it, so the buyer got it in an email of its own. */
  isLate: Schema.Boolean,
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

/** To go on with higher numbers, such as those of another program. `null` leaves them as they are. */
const ChosenNext = Schema.Struct({
  invoice: Schema.NullOr(Schema.Int),
  credit_note: Schema.NullOr(Schema.Int),
});

const Next = Schema.Struct({ invoice: NextNumber, credit_note: NextNumber });
const Version = Schema.Struct({
  ...Issuer.fields,
  revision: Schema.String,
  since: Schema.Int,
  until: Schema.NullOr(Schema.Int),
});

/** What somebody can narrow the list by. `null` for all. */
export const narrowing = {
  kind: Schema.NullOr(Kind),
  /** The ID of an issuer. */
  issuer: Schema.NullOr(Schema.String),
  /** Whether the buyer can have it. Both if it is left out. */
  isReady: Schema.optionalKey(Schema.Boolean),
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
  /** The QR payload, if the authority supplied one. */
  code: Schema.optionalKey(Schema.String),
});
export type Registration = typeof Registration.Type;

const submission = { authority: Schema.NonEmptyString, submission: Schema.String, at: Schema.Int };
const acceptance = { status: Schema.Literal("accepted"), registration: Registration };
const rejection = { status: Schema.Literal("rejected"), reason: Schema.NonEmptyString };
/** Only a lookup can confirm that a submission never reached the authority. */
export const InvoiceAnswer = Schema.Union([
  Schema.Struct(acceptance),
  Schema.Struct(rejection),
  Schema.Struct({ status: Schema.Literal("pending") }),
  Schema.Struct({ status: Schema.Literal("absent") }),
]);
export type InvoiceAnswer = typeof InvoiceAnswer.Type;

export const Fiscalisation = Schema.Union([
  Schema.Struct({ ...submission, status: Schema.Literals(["pending", "unknown"]) }),
  Schema.Struct({ ...submission, ...acceptance }),
  Schema.Struct({ ...submission, ...rejection }),
]);
export type Fiscalisation = typeof Fiscalisation.Type;

const issuance = {
  /** Of all with this name, only the first is issued. Start it with the name of your module. */
  once: Schema.String,
  kind: Kind,
  sale: Schema.optionalKey(Sale),
  reason: Schema.optionalKey(Schema.String),
  ...source,
  /** The attempt that paid for this purchase, if the source tracks attempts. */
  sourceAttempt: Schema.optionalKey(Schema.String),
  /** `null` for the main one, or for whoever issued what a credit note takes back. */
  issuer: Schema.NullOr(Schema.String),
  currency: Schema.String,
  language: Schema.String,
  buyer: Buyer,
  /**
   * With `null`, use the individual's region if the tax depends on it, otherwise the issuer's
   * place. A business billing address never determines supply. A credit uses its invoice's place.
   */
  place: Schema.NullOr(SupplyPlace),
  /** Where the customer receives the service, used only when the issuer taxes by region. */
  customerRegion: Schema.optionalKey(SupplyPlace),
  /** In milliseconds since 1970. The time zone of the issuer says which day that was. */
  suppliedAt: Schema.Int,
  /**
   * `back` is for a credit note of a seller that keeps no books of its lines: so much money of
   * whatever its invoices still say.
   */
  lines: Schema.Union([
    Schema.NonEmptyArray(DocumentLine),
    Schema.Struct({ back: Schema.Int, invoice: Schema.optionalKey(Schema.String) }),
  ]),
};

export const invoices = contract("invoices", {
  operations: {
    issue: operation({
      says: "Issues an invoice or a credit note, with the next number of its series.",
      input: issuance,
      /**
       * `null` if it can't have a number yet. It is issued as soon as it can. Also `null` for a credit
       * note about something that never had an invoice.
       */
      output: Schema.NullOr(Named),
      who: byModules,
    }),
    request: operation({
      says: "Save the accepted sale for issuance after the selling transaction commits.",
      input: {
        ...issuance,
        kind: Schema.Literal("invoice"),
        sale: Sale,
        lines: Schema.NonEmptyArray(DocumentLine),
      },
      output: Schema.Void,
      who: byModules,
    }),
    credit_groups: operation({
      says: "Group credit lines that can share a note, including invoices waiting for numbers.",
      input: { ...source, lines: Schema.Array(DocumentLine) },
      output: Schema.Array(Schema.Array(DocumentLine)),
      who: byModules,
      reads: true,
    }),
    remaining: operation({
      says: "What can still be credited on each invoice line, including documents awaiting numbers.",
      input: source,
      output: Schema.Array(DocumentLine),
      who: byModules,
      reads: true,
    }),
    available: operation({
      says: "Only the archived and cleared documents that may be linked from a buyer page.",
      input: source,
      output: Schema.Array(Named),
      who: byModules,
      reads: true,
    }),
    correct: operation({
      says: "Takes back the selected invoice with a credit note, and issues a new one for another buyer or place. No money moves.",
      input: {
        /** Of all with this name, only the first is done. Start it with the name of your module. */
        once: Schema.String,
        ...source,
        number: Schema.String,
        reason: Schema.String,
        buyer: Buyer,
        /** Keep the original supply place and taxes even if an individual's address changes. */
        billingOnly: Schema.optionalKey(Schema.Boolean),
      },
      output: Schema.Struct({ credit_note: Named, invoice: Named }),
      who: byModules,
    }),
    about: operation({
      says: "The invoices and credit notes about one thing, the oldest first.",
      input: source,
      output: Schema.Array(Listed),
      who: reading,
      reads: true,
    }),
    copies: operation({
      says: "The issued documents for these purchases, without the links that open them.",
      input: { source: Schema.String, ids: Schema.Array(Schema.String) },
      output: Schema.Array(Document),
      who: byModules,
      reads: true,
    }),
    issued_between: operation({
      says: "What a module sold according to its invoices of some time, the oldest first. They stay when the books go back to an earlier moment.",
      /** In milliseconds since 1970, both included. */
      input: { source: Schema.String, from: Schema.Int, until: Schema.Int },
      output: Schema.Array(
        Schema.Struct({
          sourceId: Schema.String,
          sourceAttempt: Schema.NullOr(Schema.String),
          number: Schema.String,
          title: Schema.String,
          buyer: Schema.String,
        }),
      ),
      who: byModules,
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
    needs_place: operation({
      says: "What a seller has to know of its buyer before they pay, for the tax or for the invoice.",
      input: {},
      /** `null` until staff have named the main issuer. */
      output: Schema.NullOr(
        Schema.Struct({
          /** Where the issuer is. */
          country: Schema.String,
          /** The tax depends on the region of buyers in the same country. */
          region: Schema.Boolean,
          /** The name and the address stand on the invoice. A buyer may keep the address to themselves. */
          address: Schema.Boolean,
        }),
      ),
      who: byModules,
      reads: true,
    }),
    collects: operation({
      says: "Where one registration of the business collects tax, for a seller that works it out.",
      /** `null` for the main one. */
      input: { issuer: Schema.NullOr(Schema.String) },
      /** `null` until staff have said who issues invoices. Then the business collects no tax. */
      output: Schema.NullOr(
        Schema.Struct({
          id: Schema.String,
          seller: Seller,
          timeZone: Issuer.fields.timeZone,
          collects: Issuer.fields.collects,
        }),
      ),
      who: byModules,
      reads: true,
    }),
    begin_registration: operation({
      says: "Reserve the submission before contacting the authority. After interruption look it up by the same reference.",
      input: { id: Schema.String, authority: Schema.NonEmptyString },
      output: Schema.Struct({
        action: Schema.Literals(["submit", "reconcile", "done"]),
        submission: Schema.String,
      }),
      who: byModules,
      waits: true,
    }),
    record_registration: operation({
      says: "Record the definitive answer to a fiscal submission. A timeout leaves the submission unresolved.",
      input: {
        id: Schema.String,
        authority: Schema.NonEmptyString,
        result: Schema.Union([Schema.Struct(acceptance), Schema.Struct(rejection)]),
      },
      output: Schema.Void,
      who: byModules,
    }),

    issuers: operation({
      says: "Who issues invoices, with their numbers and where each collects tax.",
      input: {},
      output: Schema.Struct({
        issuers: Schema.Array(
          Schema.Struct({
            ...Version.fields,
            next: Next,
          }),
        ),
        /** How many documents wait until somebody issues them. */
        waiting: Schema.Int,
        /**
         * The site was put back from a backup once, so buyers may have numbers that nobody here knows.
         * Say so before staff begin with other letters.
         */
        mayHaveForgotten: Schema.Boolean,
        /**
         * The site was put back from a backup, and nobody can know which numbers buyers got since. So
         * nothing is issued until somebody says which come next. Empty mostly.
         */
        toConfirm: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            legalName: Schema.String,
            next: Next,
          }),
        ),
      }),
      who: settings,
      reads: true,
    }),
    issuer_history: operation({
      says: "Registrations of one issuer, oldest first. Each applies until the next edit or removal.",
      input: { id: Schema.String },
      output: Schema.Array(Version),
      who: settings,
      reads: true,
    }),
    country: operation({
      says: "What the law of a country asks of an issuer there, to begin a form with.",
      input: { country: Schema.String },
      output: Schema.Struct({
        taxNumber: Schema.Struct({
          name: Schema.String,
          example: Schema.NullOr(Schema.String),
          /** Nobody without one may collect the tax there. */
          isNeeded: Schema.Boolean,
          /** Direct payments require it even if the shop collects nowhere. */
          neededForPayments: Schema.Boolean,
        }),
        otherNumbers: Schema.Array(
          Schema.Struct({ name: Schema.String, example: Schema.String, isNeeded: Schema.Boolean }),
        ),
        /** What a company writes about its legal form there, or `null` if nobody asks for it. */
        legalForm: Schema.NullOr(Schema.String),
        yearStarts: Schema.Int,
        keepsFor: Schema.Int,
        /** Whether Pakshi knows the law there. Otherwise it is what most countries ask for. */
        isKnown: Schema.Boolean,
        /** The most characters that a number can have, or `null` if nobody says so. */
        numberLength: Schema.NullOr(Schema.Int),
        /** What the payment page asks every buyer for, because the law there wants it. */
        asksBuyersFor: Schema.NullOr(Schema.Literals(["region", "address"])),
        /**
         * The site takes money in several, and a document shows its tax only in its own. Some countries
         * want it in theirs too.
         */
        hasSeveralCurrencies: Schema.Boolean,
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
      // After the database went back, it reads the copies of what was issued since first.
      waits: true,
      input: {
        /** `null` for a new one. */
        id: Schema.NullOr(Schema.String),
        /** Refuse an edit if the registration or either series changed after preview. */
        expected: Schema.optionalKey(Schema.Struct({ revision: Schema.String, next: Next })),
        issuer: IssuerForm,
        next: ChosenNext,
      },
      output: Schema.Struct({ id: Schema.String, revision: Schema.String }),
      who: settings,
      thing: "issuer",
    }),
    confirm_numbers: operation({
      says: "Says which numbers come next after the site was put back from a backup.",
      input: {
        issuers: Schema.Array(
          Schema.Struct({ id: Schema.String, invoice: Schema.Int, credit_note: Schema.Int }),
        ),
      },
      output: Schema.Void,
      who: settings,
    }),
    remove_issuer: operation({
      says: "Takes away who issues invoices. Their documents stay, and can still get a credit note.",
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
        issuerId: Schema.String,
        sourceAttempt: Schema.NullOr(Schema.String),
        isArchived: Schema.Boolean,
        isReady: Schema.Boolean,
        /** The first day on which it may be deleted. */
        keepUntil: Schema.String,
        fiscalisation: Schema.NullOr(Fiscalisation),
        document: Document,
        /** Where the tax is due, in words such as "Rajasthan, India". */
        place: Schema.String,
        /** Empty until release. Show the finished document in a frame without scripts. */
        html: Schema.String,
        /** `null` if nobody registers documents, or until it is done. */
        registration: Schema.NullOr(Registration),
        /** Somebody registers it first, so the buyer can't open it yet. */
        isRegistering: Schema.Boolean,
        /** The receipt went out without it, so the buyer got it in an email of its own. */
        isLate: Schema.Boolean,
        /** Another invoice took its place, because it was wrong. */
        isReplaced: Schema.Boolean,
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
    ready: hook({
      says: "The archived document can go to its buyer. Save a delivery job if the receipt already went out.",
      input: { once: Schema.String, ...source, kind: Kind, wasDeferred: Schema.Boolean },
      output: Schema.Struct({ sends: Schema.Boolean }),
    }),
    /** Queue by document ID. A restore repeats this hook for unfinished submissions. Call begin_registration before each submission or lookup. */
    issued: hook({
      says: "An invoice or a credit note has a number. At most one fiscal authority may claim it.",
      input: {
        id: Schema.String,
        once: Schema.String,
        issuer: Schema.String,
        ...source,
        document: Document,
      },
      output: Schema.Struct({ authority: Schema.NullOr(Schema.NonEmptyString) }),
    }),
  },
});
