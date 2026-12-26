import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";

const key = "pakshi.role";

/** The role that an owner looks at Studio with in this tab, or `null` for their own. */
export const roleLookedAt = () => sessionStorage.getItem(key);

/** A link that opens in a new tab has the role in its address, because the storage stays behind. */
export function takeRoleFromAddress() {
  const { as }: { readonly as?: unknown } = defaultParseSearch(location.search);
  if (typeof as === "string") sessionStorage.setItem(key, as);
  const role = roleLookedAt();
  addEventListener("pageshow", ({ persisted }) => {
    // The Back button can bring back a page as it was, and it would show another role than it has.
    if (persisted && roleLookedAt() !== role) location.reload();
  });
}

/**
 * Opens Studio anew, so that nothing stays from what they saw before. Only the new page keeps the
 * role, because the browser may ask them first and they may stay.
 */
export const lookAsRole = (role: string) =>
  location.assign(`/studio/${defaultStringifySearch({ as: role })}`);

export const lookAsOneself = () => sessionStorage.removeItem(key);

/** Opens Studio with their own role, unless they stay when the browser asks. */
export function goBackToOwn(address: string) {
  addEventListener("pagehide", lookAsOneself, { once: true });
  location.assign(address);
}

/** The same page with their own role, after the Runtime has refused the other one. */
export function reloadAsOneself() {
  lookAsOneself();
  const address = new URL(location.href);
  address.searchParams.delete("as");
  location.replace(address);
}
