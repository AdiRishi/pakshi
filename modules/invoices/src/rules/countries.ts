/*
 * What the law of a country asks of its documents, as far as Pakshi knows it. An accountant confirms
 * each of these. They are in this one file, so that a correction is one line. Staff can set another
 * name for their number and another start of the year on an issuer, and keep documents for longer.
 */

/** The names of a document, as `title.*` in the texts. */
interface Titles {
  readonly invoice: "invoice" | "receipt" | "tax_invoice" | "vat_invoice";
  readonly credit_note: "adjustment_note" | "credit_note";
}

export interface CountryRules {
  /** The number that a business has for the tax: what people there call it, and how it looks. */
  readonly taxNumber: {
    readonly name: string;
    readonly example: string | null;
    readonly pattern?: RegExp;
    /** Nobody without the number may charge the tax. */
    readonly isNeeded?: true;
    /** The region that a number belongs to, if it says so. */
    readonly regionOf?: (number: string) => string | undefined;
  };
  /** What else the law wants to stand beside it, such as the number of the company. */
  readonly otherNumbers: readonly {
    readonly name: string;
    readonly example: string;
    /** Every business there has one. */
    readonly isNeeded?: true;
  }[];
  /** What a company has to say of itself in one line, such as its legal form and its capital. */
  readonly legalForm: { readonly example: string } | null;
  /** The month in which the tax year starts, for the series of numbers. */
  readonly yearStarts: number;
  /** How many years the business has to keep a document, at least. */
  readonly keepsFor: number;
  readonly titles: Titles;
  /** The law names the title in English, so it stands there beside one in another language. */
  readonly titleInEnglish: boolean;
  /** The words that the law asks for on an export, as a name in the texts. */
  readonly onExport: "why.export" | "why.exportUnderBond";
  /** What a number may look like, where the law says it. */
  readonly number: { readonly length: number; readonly letters: RegExp } | null;
  readonly paper: "A4" | "letter";
  /** An invoice names its buyer with their address, also a private one. */
  readonly namesBuyer: boolean;
  /**
   * How many days ahead a buyer hears that a plan of a year or longer renews. A lawyer confirms each,
   * as an accountant does the others.
   */
  readonly noticeOfYear: number;
  /**
   * A tax that has other names on a document: two equal parts where the buyer is in the region of the
   * issuer, and one elsewhere. So a seller has to know the region of its buyer. This is for one that
   * only knows the whole rate, whatever it calls the tax.
   */
  readonly byRegion: {
    readonly inside: (region: string) => readonly [string, string];
    readonly outside: string;
  } | null;
}

/** The first two digits of a GSTIN, with the state that they stand for. */
const statesOfIndia = new Map([
  ["01", "JK"],
  ["02", "HP"],
  ["03", "PB"],
  ["04", "CH"],
  ["05", "UK"],
  ["06", "HR"],
  ["07", "DL"],
  ["08", "RJ"],
  ["09", "UP"],
  ["10", "BR"],
  ["11", "SK"],
  ["12", "AR"],
  ["13", "NL"],
  ["14", "MN"],
  ["15", "MZ"],
  ["16", "TR"],
  ["17", "ML"],
  ["18", "AS"],
  ["19", "WB"],
  ["20", "JH"],
  ["21", "OD"],
  ["22", "CG"],
  ["23", "MP"],
  ["24", "GJ"],
  ["25", "DH"],
  ["26", "DH"],
  ["27", "MH"],
  ["28", "AP"],
  ["29", "KA"],
  ["30", "GA"],
  ["31", "LD"],
  ["32", "KL"],
  ["33", "TN"],
  ["34", "PY"],
  ["35", "AN"],
  ["36", "TS"],
  ["37", "AP"],
  ["38", "LA"],
]);
/** Union territories without an assembly of their own, where the tax of the state has another name. */
const withoutAssembly = ["AN", "CH", "DH", "LA", "LD"];

const usual: CountryRules = {
  taxNumber: { name: "VAT", example: null },
  otherNumbers: [],
  legalForm: null,
  yearStarts: 1,
  keepsFor: 10,
  titles: { invoice: "invoice", credit_note: "credit_note" },
  titleInEnglish: false,
  onExport: "why.export",
  number: null,
  paper: "A4",
  namesBuyer: false,
  // California asks for 15 to 45 days: https://california.public.law/codes/business_and_professions_code_section_17602
  noticeOfYear: 30,
  byRegion: null,
};

const known = {
  // Rule 46 of the CGST Rules says what a number looks like. Section 36 of the Act asks for 72 months
  // from the annual return, so eight years from the day of issue are on the safe side.
  IN: {
    taxNumber: {
      name: "GSTIN",
      example: "08AAPFR1234C1Z5",
      pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][\dA-Z]Z[\dA-Z]$/u,
      // Section 32 of the Act: whoever isn't registered must not collect the tax.
      isNeeded: true,
      regionOf: (number: string) => statesOfIndia.get(number.slice(0, 2)),
    },
    yearStarts: 4,
    keepsFor: 8,
    titles: { invoice: "tax_invoice", credit_note: "credit_note" },
    titleInEnglish: true,
    onExport: "why.exportUnderBond",
    byRegion: {
      inside: (region: string) => ["CGST", withoutAssembly.includes(region) ? "UTGST" : "SGST"],
      outside: "IGST",
    },
    number: { length: 16, letters: /^[\dA-Za-z/-]*$/u },
  },
  // Section 20 of the VAT Act: "VAT INVOICE" in a prominent place, kept for at least five years.
  MU: {
    taxNumber: { name: "VAT", example: "20456789" },
    otherNumbers: [{ name: "BRN", example: "C07012345" }],
    yearStarts: 7,
    keepsFor: 5,
    titles: { invoice: "vat_invoice", credit_note: "credit_note" },
    titleInEnglish: true,
  },
  AU: {
    taxNumber: { name: "ABN", example: "51 824 753 556", pattern: /^\d{11}$/u },
    yearStarts: 7,
    keepsFor: 5,
    titles: { invoice: "tax_invoice", credit_note: "adjustment_note" },
    titleInEnglish: true,
  },
  GB: {
    taxNumber: { name: "VAT", example: "GB123456789" },
    yearStarts: 4,
    keepsFor: 6,
    titles: { invoice: "vat_invoice", credit_note: "credit_note" },
  },
  // Ten years from the end of the business year, so eleven from the day of issue are on the safe side.
  // Article 242 nonies A of annex II of the tax code asks for the buyer's name and address. A consumer
  // may object to the address.
  FR: {
    taxNumber: { name: "N° TVA", example: "FR40123456824" },
    otherNumbers: [{ name: "SIREN", example: "123 456 824", isNeeded: true }],
    legalForm: { example: "SAS au capital de 10 000 €" },
    namesBuyer: true,
    // One to three months: https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000034072591/
    noticeOfYear: 60,
    keepsFor: 11,
  },
  US: {
    taxNumber: { name: "Tax ID", example: "12-3456789" },
    keepsFor: 7,
    titles: { invoice: "receipt", credit_note: "credit_note" },
    paper: "letter",
  },
  CA: {
    taxNumber: { name: "GST/HST", example: "123456789 RT0001" },
    keepsFor: 6,
    paper: "letter",
  },
} satisfies { readonly [country: string]: Partial<CountryRules> };

export const isKnown = (country: string): country is keyof typeof known =>
  Object.hasOwn(known, country);

export const rulesOf = (country: string): CountryRules => ({
  ...usual,
  ...(isKnown(country) && known[country]),
});

/** What a seller has to ask every buyer for. A region is a part of an address, so it never is both. */
export function asksBuyersFor({ byRegion, namesBuyer }: CountryRules): "region" | "address" | null {
  if (byRegion) return "region";
  return namesBuyer ? "address" : null;
}
