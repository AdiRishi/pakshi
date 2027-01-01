import type { CollectionDefinition } from "./site.ts";

/** The newest format that anybody outside can have. Each release of Pakshi sets it to `siteFormat`. */
export const releasedFormat = 6;

/**
 * Why each format is another one than that before it. A change that a site or a Runtime of the version
 * before can't read needs a reason of its own if that version is released. If it isn't, nobody has
 * such a site, so add a sentence to the last reason. `apps/runtime/tests/promise` finds such a change.
 */
export const formatReasons = [
  "The first one.",
  "A definition says what each role may do.",
  "A site has its texts in several languages.",
  "Each collection says who may see its values, and how long it keeps them.",
  "A site knows the Runtime by its binding and has no secret for it, and a sale has a tax code and the place of the buyer. The caller says whose records it reads and writes, and not each call. A payment that a visitor made for somebody else comes without its buyer. A subscription can renew every week or quarter and can be a price in parts, so a site says how many there are. Several handlers can hear one event, and each has a name. A site can be open to the people of some domains. A price in parts for a record has a name in once. An order can be unpaid. The site has events of its own beside those of its extensions, and an event can say that it is sent once. A site arranges the menu of Studio, works out numbers for its first page, and checks what somebody saves. Somebody who is signed in can get prices in the currency that a field of their account names. An order can leave in several parcels, which have the tracking. Each order has a private address of its own, so a checkout says no page for buyers who have paid, and whoever opens an order gets neither its email address nor its account. A parcel says what became of it. A site sends the parts of an email and names a permission when it writes to staff. It names the services that hear about its events. An order can be paid at the door, and is placed before its money is there. A cart lists its problems together. A site has the checkout on a page of its own. An app can supply its own users, including users without email addresses. Sites and installed modules can add pages to Studio. A restored subscription can report that renewal is held for buyer approval. The Runtime sends the staff member to the site when they open or export a report. Stock history identifies transfers out of and into a location. A subscription reports provider enrollment, renewal and pending cancellation. A site can list stock items at every location, correct one location and read the orders that wait for an item. Studio calls the page for discount codes promotions, and has another one for price lists. A promotion that replaces another one says what becomes of its limit. A site can try an address and ask a courier for its services before it saves a delivery method. It saves or deletes a delivery method or a zone at the revision that it read. A form sends the revision of the staff questions the visitor saw. Order pages can report a payment hold. Installed modules can declare staff permissions for their own actions. Returns and return quotes require a nonempty order line ID. A return can cancel goods when a courier collects no payment. A refund lists the credit notes for each buyer, with their amounts and tax. Number fields accept 0 to 100 decimal places. A batch can require active accounts and verified email addresses. A seller's goods limit includes its currency. Invoice settings say whether direct payments require a tax number. Shop keeps the tax calculation and effective rates for the original sale and each accepted revision. Invoices distinguish individuals from businesses and keep the names and values of the buyer's registration numbers. A fiscal authority can register an invoice or credit note without supplying a QR code. A site can set how many days to keep private copies of email. Extensions declare staff permissions under their permanent IDs.",
  "A record can name the reference that determines staff access. Earlier Runtimes cannot enforce it. A staff action carries its name through calls and workflows, with its original permissions for an unscoped action or the saved scope and version for a scoped action. The Runtime marks calls made for reports and tiles so that staff directory restrictions also apply to nested reads.",
  "A shop can register tax providers. Earlier Runtimes would ignore the calculators. Shop tax calculations and revisions can identify an external provider and its quote. Collections can specify the initial fields of a Studio table in order. A named site email can arrange its wording and facts and show a table with a total. A named message can require a button whose destination the site supplies when it sends the email. A site can mark individual email rows as optional. Sales reports return order numbers as text because orders placed after a restore include a series prefix. A site can declare email audiences with inputs and an optional collection destination. The Runtime attaches a selection ID to staff calls while an audience runs, including nested handlers. A shop can offer return requests and link partial inspections to them. Staff can close an approved return whose remaining items are not coming back. Payments separate pending refunds, completed refunds and disputes. Sites choose an index for each search field and a mode for each query. Forms, actions and email code requests can require a Turnstile token. A site can name each save of a location, so that an earlier Runtime would refuse it.",
];

/**
 * The form of a site's definition, and of the messages between the site and the Runtime. The build
 * writes it into the definition, and each message belongs to a release, which has one.
 */
export const siteFormat = formatReasons.length;

export const hasStaffScope = ({
  collections,
}: {
  readonly collections: Readonly<Record<string, Pick<CollectionDefinition, "staffScope">>>;
}) => Object.values(collections).some((one) => one.staffScope !== undefined);

export interface FormatRange {
  readonly oldest: number;
  readonly newest: number;
}

/**
 * What the Runtime of this version works with. If a site of the version before can't go on, `oldest`
 * is the newest one.
 */
export const acceptedFormats: FormatRange = { oldest: 5, newest: siteFormat };

/** Why a Runtime can't run a release with this format, and what to do. `null` if it can. */
export function refuseFormat(format: number, { oldest, newest }: FormatRange) {
  if (format > newest)
    return "This release needs a newer version of Pakshi's Runtime. Update `@pakshi/cli` and deploy again. On Pakshi Cloud, build the site with an earlier version of `pakshi`.";
  if (format < oldest)
    return "This release was built with a version of `pakshi` that the Runtime no longer works with. Update `pakshi` in the site, build it again and deploy.";
  return null;
}
