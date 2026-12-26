import type { FieldDefinition } from "@repo/definition";
import { inEnglish, type Said } from "@repo/definition/texts";

import { describeValue } from "../stored/scalars.ts";
import { forVisitors } from "../texts/index.ts";

/** What is wrong with a value. It becomes a sentence for each kind of reader. */
export type Reason =
  | { readonly is: "required" }
  /** Somebody made room for a picture in a text, and never chose one. */
  | { readonly is: "no picture" }
  | { readonly is: "too long"; readonly most: number; readonly has: number }
  | { readonly is: "badly written"; readonly format: "email" | "phone" | "url" }
  | { readonly is: "too precise"; readonly decimals: number }
  | { readonly is: "too small"; readonly least: number }
  | { readonly is: "too large"; readonly most: number }
  | { readonly is: "no option"; readonly chosen: string; readonly options: readonly string[] }
  | { readonly is: "too few"; readonly least: number; readonly has: number }
  | { readonly is: "too many"; readonly most: number; readonly has: number }
  | { readonly is: "another kind"; readonly field: FieldDefinition }
  /** A price has no amount in these currencies. */
  | { readonly is: "no amount"; readonly currencies: readonly string[] }
  | { readonly is: "file gone" }
  /** `why` is a whole sentence, such as "This image is damaged." */
  | { readonly is: "refused file"; readonly why: Said; readonly fix: string | undefined }
  /** A part of an address, with what to say about it to each. */
  | { readonly is: "wrong part"; readonly says: Said; readonly why: string }
  /** Something that only the site's code can cause. */
  | { readonly is: "other"; readonly what: string };

/** For whoever wrote the code. It follows the name of the field. */
export function forDeveloper(reason: Reason): string {
  switch (reason.is) {
    case "required":
      return "is required.";
    case "no picture":
      return "needs a picture.";
    case "too long":
      return `can have ${reason.most} characters, and has ${reason.has}.`;
    case "badly written":
      return `needs ${{ email: "an email address", phone: "a phone number", url: "a web address, as in https://example.com" }[reason.format]}.`;
    case "too precise":
      return reason.decimals ? `can have ${reason.decimals} decimals.` : "needs a whole number.";
    case "too small":
      return `can't be below ${reason.least}.`;
    case "too large":
      return `can't be above ${reason.most}.`;
    case "no option":
      return `can't be "${reason.chosen}". Choose from ${reason.options.join(", ")}.`;
    case "too few":
      return `needs at least ${reason.least}, and has ${reason.has || "none"}.`;
    case "too many":
      return `has room for ${reason.most}, and has ${reason.has}.`;
    case "another kind":
      return `needs ${describeValue(reason.field)}.`;
    case "no amount":
      return `needs an amount in ${reason.currencies.join(" and ")}.`;
    case "file gone":
      return "needs a file that is still there. Upload it again.";
    case "refused file":
      return `was refused. ${inEnglish(reason.why)}${reason.fix === undefined ? "" : ` ${reason.fix}`}`;
    case "wrong part":
      return reason.why;
    case "other":
      return reason.what;
  }
}

/** For whoever filled it in, beside the input: visitors, people with an account, and staff. */
export function sayTo(reason: Reason): Said {
  switch (reason.is) {
    case "required":
      return forVisitors.said("required");
    case "no picture":
      return forVisitors.said("noPicture");
    case "too long":
      return forVisitors.said("tooLong", { most: reason.most, has: reason.has });
    case "badly written":
      return forVisitors.said(reason.format);
    case "too precise":
      return reason.decimals
        ? forVisitors.said("decimals", { most: reason.decimals })
        : forVisitors.said("wholeNumber");
    case "too small":
      return forVisitors.said("tooSmall", { least: reason.least });
    case "too large":
      return forVisitors.said("tooLarge", { most: reason.most });
    case "no option":
      return forVisitors.said("option");
    case "too few":
      return reason.has
        ? forVisitors.said("tooFew", { least: reason.least, has: reason.has })
        : forVisitors.said("tooFewNone", { least: reason.least });
    case "too many":
      return forVisitors.said("tooMany", { most: reason.most, has: reason.has });
    case "another kind":
      return sayAbout(reason.field);
    case "no amount":
      return forVisitors.said("amount", { currency: { all: reason.currencies } });
    case "file gone":
      return forVisitors.said("fileGone");
    case "refused file":
      return reason.why;
    case "wrong part":
      return reason.says;
    case "other":
      return forVisitors.said("notHere");
  }
}

function sayAbout(field: FieldDefinition): Said {
  switch (field.kind) {
    case "number":
      return forVisitors.said("number");
    case "money":
      return forVisitors.said("amount", { currency: field.currency });
    case "amount":
      return forVisitors.said("amount", { currency: { oneOf: field.currencies } });
    case "price":
      return forVisitors.said("amountEach");
    case "date":
      return forVisitors.said("date");
    case "time":
      return forVisitors.said("time");
    case "datetime":
      return forVisitors.said("skippedTime");
    case "transcript":
      return forVisitors.said("subtitles");
    case "slug":
      return forVisitors.said("letters");
    default:
      return forVisitors.said("notHere");
  }
}
