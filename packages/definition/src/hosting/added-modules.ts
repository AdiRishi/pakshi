/** The newest protocol that anybody outside can have. Each release of Pakshi sets it to `addedProtocol`. */
export const releasedProtocol = 0;

/**
 * Why each protocol is another one than that before it. As long as the last one isn't released, a
 * change adds a sentence to its reason, as for the format of a site.
 */
export const protocolReasons = [
  "The first one. A module sends the parts of an email and names a permission when it writes to staff. An app can sign in its own users, who can have no email address. Each job declares its payload version. A restored subscription can report that renewal is held for buyer approval. Hosted previews require a module entry that disables the supplied HTTP client. A subscription reports provider enrollment, renewal and pending cancellation. Number fields accept 0 to 100 decimal places. A module can supply the button destination when sending a named email. Payments separate pending refunds, completed refunds and disputes.",
];

/**
 * What the Runtime has in common with the modules that a site added. They bring their own version of
 * `@pakshi/module`, and an operator can change the Runtime without building the site again. It is
 * another one after a change with which such a module can't go on, in `packages/module/src/added` or
 * in the contracts that `@pakshi/module/contracts` has.
 */
export const addedProtocol = protocolReasons.length;

/**
 * The file beside the Runtime with those modules. The build of a site makes it, and the Runtime
 * imports it under this name.
 */
export const addedModulesFile = "added-modules.js";
/** What it says for a site that added none. */
export const noAddedModules = `export default { protocol: ${addedProtocol}, modules: [] };\n`;

const pagesStart = `export default { protocol: ${addedProtocol}, modules: [], studioPages:Object.fromEntries(`;
const pagesEnd = ") };\n";

/** Studio pages are browser code carried as strings by the Runtime. */
export const studioPagesModule = (pages: readonly (readonly [string, string])[]) =>
  pages.length ? pagesStart + JSON.stringify(pages) + pagesEnd : noAddedModules;

export const studioPagesJson = (code: string) =>
  code.startsWith(pagesStart) && code.endsWith(pagesEnd)
    ? code.slice(pagesStart.length, -pagesEnd.length)
    : null;
