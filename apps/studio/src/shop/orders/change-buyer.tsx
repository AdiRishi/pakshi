import { partsOfPlace, placeIn } from "@repo/addresses";
import { AddressField, FormDialog, Notice, TextField, useForm } from "@repo/ui";
import { useState } from "react";

import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useCountryName } from "../countries.ts";
import type { Order } from "../data.ts";
import { useOrderCall } from "./use-order-call.ts";
import { words } from "./words.ts";

interface ChangeBuyerProps {
  order: Pick<
    Order,
    "id" | "revision" | "buyer" | "phone" | "address" | "recipient" | "canChangeBeforeBalance"
  >;
  onClose: () => void;
}

/** Corrects who gets an order that hasn't left yet, and where. */
export function ChangeBuyer({ order, onClose }: ChangeBuyerProps) {
  const text = useWords(words);
  const call = useOrderCall();
  const countryName = useCountryName();
  const [reviewed, setReviewed] = useState(order);
  const { id, revision, buyer, phone, address, recipient, canChangeBeforeBalance } = reviewed;
  const changed = order.revision !== revision;
  const form = useForm({
    saved: {
      ...buyer,
      recipient: recipient ?? "",
      phone: phone ?? "",
      address: address && placeIn(address),
    },
    required: ["name", "email"],
    save: (values) =>
      atFields(() =>
        call("orders.change_buyer", {
          id,
          revision,
          name: values.name,
          email: values.email,
          phone: values.phone || null,
          recipient: values.recipient || null,
          address: values.address,
        }),
      ),
  });
  const { address: typed } = form.values;

  function reapply() {
    if (order.address && address && typed) {
      const next = { ...placeIn(order.address) };
      for (const part of partsOfPlace) {
        if (typed[part] !== address[part]) next[part] = typed[part];
      }
      form.change("address", next);
    } else {
      form.change("address", null);
    }
    setReviewed(order);
  }

  return (
    <FormDialog
      form={form}
      title={address ? text.changeTitle : text.changeBuyerTitle}
      description={text.changeHelp}
      submit={changed ? undefined : text.save}
      done={text.saved}
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      {changed && !form.isSaving && (
        <Notice
          tone="bad"
          title={text.contactChanged}
          actions={[{ label: text.reapply, onAction: reapply }]}
        >
          <p>
            <strong>{text.buyer}</strong>{" "}
            {[order.buyer.name, order.buyer.email, order.phone].filter(Boolean).join(", ")}
          </p>
          {order.address && (
            <p>
              <strong>{text.deliverTo}</strong> {order.address.lines.join(", ")}
            </p>
          )}
          <p>{text.reviewContact}</p>
        </Notice>
      )}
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
            onTakeTheirs={form.field("address").onTakeTheirs}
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
