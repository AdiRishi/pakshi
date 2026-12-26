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
  };
  /** What else the law wants to stand beside it, such as the number of the company. */
  readonly otherNumbers: readonly { readonly name: string; readonly example: string }[];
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
  /**
   * A tax that has other names on a document: two equal parts where the buyer is in the region of the
   * issuer, and one elsewhere. For a seller that only knows the whole rate.
   */
  readonly byRegion: {
    readonly name: string;
    readonly inside: readonly [string, string];
    readonly outside: string;
  } | null;
}

const usual: CountryRules = {
  taxNumber: { name: "VAT", example: null },
  otherNumbers: [],
  yearStarts: 1,
  keepsFor: 10,
  titles: { invoice: "invoice", credit_note: "credit_note" },
  titleInEnglish: false,
  onExport: "why.export",
  number: null,
  paper: "A4",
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
    },
    yearStarts: 4,
    keepsFor: 8,
    titles: { invoice: "tax_invoice", credit_note: "credit_note" },
    titleInEnglish: true,
    onExport: "why.exportUnderBond",
    byRegion: { name: "GST", inside: ["CGST", "SGST"], outside: "IGST" },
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
