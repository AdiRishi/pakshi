import { FieldRow, Fields, Form, Notice, NumberField, Page, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { ComponentProps } from "react";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { words } from "./words.ts";

type ToConfirm = Answer<"invoices.issuers">["toConfirm"];

interface ConfirmNumbersProps {
  issuers: ToConfirm;
  back: ComponentProps<typeof Page>["back"];
}

/** After a backup was put into a new site, only a person knows which numbers buyers have. */
export function ConfirmNumbers({ issuers, back }: ConfirmNumbersProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const known: Readonly<Record<string, number | null>> = Object.fromEntries(
    issuers.flatMap(({ id, next }) => [
      [`${id} invoice`, next.invoice.count],
      [`${id} credit_note`, next.credit_note.count],
    ]),
  );
  const form = useForm({
    saved: known,
    required: Object.keys(known),
    save: (values) =>
      atFields(async () => {
        await api.call("invoices.confirm_numbers", {
          issuers: issuers.map(({ id }) => ({
            id,
            invoice: values[`${id} invoice`] ?? 1,
            credit_note: values[`${id} credit_note`] ?? 1,
          })),
        });
        await client.invalidateQueries({
          predicate: ({ queryKey }) =>
            String(queryKey[0]).startsWith("invoices.") || queryKey[0] === "attention.list",
        });
      }),
  });
  return (
    <Page
      title={text.confirmTitle}
      {...(back && { back })}
      saving={{ isNew: true, submit: text.confirmButton, done: text.confirmDone }}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
        <Notice tone="waiting">{text.confirmWhy}</Notice>
        <Form form={form}>
          {issuers.map(({ id, legalName, next }) => (
            <Fields key={id} title={legalName}>
              <FieldRow>
                <NumberField
                  label={text.nextInvoice}
                  hint={text.known(next.invoice.number)}
                  min={next.invoice.count}
                  {...form.field(`${id} invoice`)}
                />
                <NumberField
                  label={text.nextCredit}
                  hint={text.known(next.credit_note.number)}
                  min={next.credit_note.count}
                  {...form.field(`${id} credit_note`)}
                />
              </FieldRow>
            </Fields>
          ))}
        </Form>
      </div>
    </Page>
  );
}
