import { placeIn } from "@repo/addresses";
import { AddressField, FormDialog, TextField, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api } from "../../api.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { atFields } from "../../saving/refused.ts";
import { useCountryName } from "../countries.ts";
import type { Order } from "../data.ts";

interface ChangeBuyerProps {
  order: Order;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

/** Corrects who gets an order that hasn't left yet, and where. */
export function ChangeBuyer({ order, isOpen, onOpenChange }: ChangeBuyerProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const countryName = useCountryName();
  const { id, buyer, phone, address } = order;
  const place = address && placeIn(address);
  const form = useForm({
    saved: { ...buyer, phone: phone ?? "", ...(place && { address: place }) },
    required: ["name", "email"],
    save: (values) =>
      atFields(async () => {
        await api.call("orders.change_buyer", {
          id,
          name: values.name,
          email: values.email,
          phone: values.phone || null,
          address: values.address ?? null,
        });
        await refreshShopAndMoney(client);
      }),
  });
  const { address: typed } = form.values;
  return (
    <FormDialog
      form={form}
      title={t(address ? "orders.changeAddress" : "orders.changeBuyer")}
      description={t("orders.changeHelp")}
      submit={t("common.save")}
      done={t("common.saved")}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
    >
      <TextField label={t("orders.fields.name")} {...form.field("name")} />
      {typed && (
        <AddressField
          label={t("orders.fields.address")}
          hint={t("orders.countryStays", { country: countryName(typed.country) })}
          countries={[typed.country]}
          value={typed}
          onChange={(changed) => form.change("address", changed)}
          mistakeAt={(part) => form.mistakeAt(`address.${part}`)}
          isRequired
        />
      )}
      <TextField type="email" label={t("orders.fields.email")} {...form.field("email")} />
      <TextField type="tel" label={t("orders.fields.phone")} {...form.field("phone")} />
    </FormDialog>
  );
}
