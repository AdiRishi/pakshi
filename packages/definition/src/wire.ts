export {
  isPlainLocalhost,
  type NewCookie,
  readVisitorCookie,
  writeCookie,
  visitorCookieName,
  type VisitorCookie,
  cameFromHeader,
  pageHeader,
  rememberGuestHeader,
} from "./wire/cookies.ts";
export type {
  BookingAnswer,
  CourierAddress,
  CourierAnswer,
  CourierBooking,
  CourierNotice,
  CourierOffer,
  CourierParcel,
  CourierQuestion,
  CourierQuestions,
  ParcelStanding,
  SiteCourier,
} from "./wire/courier.ts";
export type {
  EmailAnswer,
  EmailAttachment,
  EmailPart,
  SiteEmailPart,
  SiteEmailMessage,
  EmailDefaults,
  EmailRefused,
  EmailRow,
  EmailText,
  EmailPurpose,
  OutgoingEmail,
} from "./wire/email.ts";
export type {
  Agreement,
  Amount,
  Charge,
  ChargeAnswer,
  Checkout,
  CheckoutAnswer,
  HistoryAnswer,
  MoneyAnswer,
  NoticeAnswer,
  OpenAnswer,
  ProviderAnswer,
  ProviderQuestion,
  ProviderQuestions,
  Refund,
  RefundAnswer,
  Refused,
  SavedMethod,
  SitePaymentProvider,
  TakenBack,
} from "./wire/payment-provider.ts";
export { goOnParameter, isOnlyKept, isSentAfterwards, markOf } from "./wire/going-on.ts";
export {
  challengeToken,
  protectedOperations,
  frenchVerificationLabels,
  formProtected,
  turnstileAction,
  emailAction,
} from "./wire/turnstile.ts";
export { formAnchor, formInputs, leastTimeOpen } from "./wire/form-inputs.ts";
export { closedPath, onlyPreviewPath, signInPage } from "./wire/pages.ts";
export { requestingPage } from "./wire/own-page.ts";
export { isSafeLink, linkedPage, linkToPage, type SitePage } from "./wire/links.ts";
export { refusalCodes, type WireProblem, type WireRefusal } from "./wire/refusal.ts";
export { wordsIn } from "./wire/rich-text.ts";
export { imageWidths, type ImageWidth } from "./wire/image-widths.ts";
export {
  nameWithOwner,
  eventHandlerName,
  handlerName,
  openAudience,
  selectionPrefix,
  readEventHandler,
  ownerOf,
  wireDate,
  wireMoney,
  withoutAmounts,
  type CallAnswer,
  type CallMessage,
  type HandleAnswer,
  type HandleMessage,
  type HandlerKind,
  type HiddenMoney,
  type Json,
  type PrivateLink,
  type RichText,
  type StoredFile,
  type StoredImage,
  type Transcript,
  type WireDate,
  type WireFile,
  type WireMoney,
  type WirePath,
  type WireText,
  type WireValue,
} from "./wire/wire.ts";

export const subscriptionRenewals = [
  "automatic",
  "by_link",
  "enrolling",
  "provider",
  "stopping",
  "held",
  "off",
  "paid",
] as const;
export type SubscriptionRenewal = (typeof subscriptionRenewals)[number];

/** Files travel beside the message, and `{ $file: 0 }` in the input stands for the first one. */
export function callBody(message: string, files: readonly File[]) {
  if (!files.length) return message;
  const form = new FormData();
  form.set("call", message);
  files.forEach((file, index) => form.set(String(index), file));
  return form;
}

/** Only the site's binding can tell the Runtime who signed in to the app. */
export const appUserHeader = "Pakshi-User";
export interface AppUser {
  /** The stable user ID from the app's session. */
  readonly id: string;
  readonly email: string | null;
  /** Only a verified address can claim a guest's purchases. */
  readonly emailVerified: boolean;
  readonly name?: string | null;
  readonly phone?: string | null;
}
/** Completed UTC days in each usage comparison period. */
export const usageDays = { default: 7, maximum: 31 } as const;
/** Maximum number of places in a single availability request. */
export const maxAvailabilityPlaces = 32;
/** The site may keep the answer to this call near the visitor. */
export const publicReadHeader = "Pakshi-Public-Read";
export const publicReadSeconds = 2;
export type {
  SiteTaxProvider,
  TaxAction,
  TaxRequest,
  TaxQuote,
  TaxSale,
  TaxReversal,
  TaxReceipt,
  TaxLookup,
} from "./wire/tax-provider.ts";
export { invoiceAuthority, type SiteInvoiceProvider } from "./wire/invoice-provider.ts";
