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

/** What is still there of a person whom somebody deletes, for the question before it. */
export function useWhatStays(): readonly string[] {
  const text = useWords(words);
  const { accounts, invoices, shop, collections } = useSite();
  const forms = useFormsByEmail();
  const hasForms =
    accounts?.join === "app" ? collections.some(({ made }) => made === "form") : forms.length > 0;
  return [
    text.eraseDelay,
    ...(shop ? [text.openOrder] : []),
    ...(accounts?.hasMemberships ? [text.transactionsStay] : []),
    ...(invoices ? [text.invoicesStay] : []),
    ...(hasForms ? [text.messagesStay] : []),
  ];
}
