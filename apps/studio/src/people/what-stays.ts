import { useWords } from "../i18n/words.ts";
import { useSite } from "../shell/site.ts";
import { words } from "./words.ts";

/** The forms that ask for an email address, by which a person's messages are found. */
export const useFormsByEmail = () =>
  useSite().collections.flatMap((form) => {
    const field = Object.entries(form.fields).find(
      ([name, one]) => one.kind === "text" && one.format === "email" && form.filters.includes(name),
    )?.[0];
    return form.made === "form" && !form.owned && field !== undefined ? [{ form, field }] : [];
  });

/** What staff need to know before deleting one person or a selection. */
export function useDeletion() {
  const text = useWords(words);
  const { accounts, invoices, shop, collections } = useSite();
  const forms = useFormsByEmail();
  const app = accounts?.join === "app";
  const hasForms = app ? collections.some(({ made }) => made === "form") : forms.length > 0;
  const consequence = (why: string, membership: string) =>
    [
      app ? text.deleteAppWhy : why,
      ...(accounts?.hasMemberships ? [membership] : []),
      text.eraseDelay,
      ...(shop ? [text.openOrder] : []),
      ...(accounts?.hasMemberships ? [text.transactionsStay] : []),
      ...(invoices ? [text.invoicesStay] : []),
      ...(hasForms ? [text.messagesStay] : []),
    ].join(" ");
  return {
    one(name: string, hasAccount: boolean) {
      const label = app ? text.deleteProfile : text.delete;
      return {
        label,
        deleted: app ? text.profileDeleted(name) : text.deleted(name),
        asks: {
          kind: "delete" as const,
          question: app ? text.deleteProfileTitle(name) : text.deleteTitle(name),
          consequence: consequence(
            hasAccount ? text.deleteWhy : text.deleteWhyNoAccount,
            text.membershipEnds,
          ),
          confirm: label,
        },
      };
    },
    many(count: string) {
      const confirm = app ? text.deleteProfilesConfirm(count) : text.deleteConfirm(count);
      const canSignIn = accounts !== null && accounts.join !== null;
      return {
        label: app ? text.deleteProfiles : text.delete,
        asks: {
          kind: "delete" as const,
          question: app ? text.deleteProfilesTitle(confirm) : text.deleteManyTitle(count),
          consequence: consequence(
            canSignIn ? text.deleteManyWhy : text.deleteWhyNoAccount,
            text.membershipsEnd,
          ),
          confirm,
        },
      };
    },
  };
}
