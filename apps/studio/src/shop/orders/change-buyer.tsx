import { placeIn } from "@repo/addresses";
import { AddressField, FormDialog, TextField, useForm } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useCountryName } from "../countries.ts";
import type { Order } from "../data.ts";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

interface ChangeBuyerProps {
  order: Pick<Order, "id" | "buyer" | "phone" | "address" | "recipient" | "canChangeBeforeBalance">;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

/** Corrects who gets an order that hasn't left yet, and where. */
export function ChangeBuyer({ order, isOpen, onOpenChange }: ChangeBuyerProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const countryName = useCountryName();
  const { id, buyer, phone, address, recipient, canChangeBeforeBalance } = order;
  const place = address && placeIn(address);
  const form = useForm({
    saved: {
      ...buyer,
      recipient: recipient ?? "",
      phone: phone ?? "",
      ...(place && { address: place }),
    },
    required: ["name", "email"],
    save: (values) =>
      atFields(() =>
        call("orders.change_buyer", {
          id,
          name: values.name,
          email: values.email,
          phone: values.phone || null,
          recipient: values.recipient || null,
          address: values.address ?? null,
        }),
      ),
  });
  const { address: typed } = form.values;
  return (
    <FormDialog
      form={form}
      title={address ? text.changeTitle : text.changeBuyerTitle}
      description={text.changeHelp}
      submit={text.save}
      done={text.saved}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
    >
      <TextField
        label={text.fields.name}
        {...form.field("name")}
        isReadOnly={canChangeBeforeBalance}
      />
      {typed && (
        <>
          <TextField
            label={text.fields.recipient}
            hint={text.recipientHint}
            {...form.field("recipient")}
          />
          <AddressField
            label={text.fields.address}
            hint={text.countryStays(countryName(typed.country))}
            countries={[typed.country]}
            value={typed}
            onChange={(changed) => form.change("address", changed)}
            mistakeAt={(part) => form.mistakeAt(`address.${part}`)}
            isRequired
          />
        </>
      )}
      <TextField
        type="email"
        label={text.fields.email}
        {...form.field("email")}
        isReadOnly={canChangeBeforeBalance}
      />
      <TextField
        type="tel"
        label={text.fields.phone}
        {...form.field("phone")}
        isReadOnly={canChangeBeforeBalance}
      />
    </FormDialog>
  );
}
