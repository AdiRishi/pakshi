import { useState } from "react";
import { useTranslation } from "react-i18next";

import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { useCountryName } from "../countries.ts";
import type { Order } from "../data.ts";
import { useShopCall } from "../use-shop-call.ts";

/** Corrects who gets an order that hasn't left yet, and where. */
export function ChangeBuyer({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const countryName = useCountryName();
  const { id, buyer, phone, address } = order;
  const [person, setPerson] = useState({ ...buyer, phone: phone ?? "" });
  const [place, setPlace] = useState(address);
  const change = useShopCall("shop.change_buyer", () => {
    toasts.add({ title: t("common.saved") });
    onClose();
  });
  const ofPerson = (name: keyof typeof person, type = "text") => (
    <TextField
      label={t(`orders.fields.${name}`)}
      type={type}
      tag={name === "phone" ? t("fields.optional") : undefined}
      value={person[name]}
      onChange={({ target }) => setPerson({ ...person, [name]: target.value })}
    />
  );
  const ofPlace = (name: Exclude<keyof NonNullable<typeof place>, "country">) =>
    place && (
      <TextField
        label={t(`orders.fields.${name}`)}
        tag={name === "line2" || name === "region" ? t("fields.optional") : undefined}
        value={place[name]}
        onChange={({ target }) => setPlace({ ...place, [name]: target.value })}
      />
    );
  return (
    <FormDialog
      title={t(address ? "orders.changeAddress" : "orders.changeBuyer")}
      description={t("orders.changeHelp")}
      action={t("common.save")}
      pending={change.isPending}
      problem={change.error ? explain(change.error) : undefined}
      onClose={onClose}
      onSubmit={() => change.mutate({ id, ...person, phone: person.phone || null, address: place })}
    >
      {ofPerson("name")}
      {place && (
        <>
          {ofPlace("line1")}
          {ofPlace("line2")}
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-3">
            {ofPlace("postcode")}
            {ofPlace("city")}
          </div>
          {ofPlace("region")}
          <p className="text-muted-foreground -mt-2 text-sm text-pretty">
            {t("orders.countryStays", { country: countryName(place.country) })}
          </p>
        </>
      )}
      {ofPerson("email", "email")}
      {ofPerson("phone", "tel")}
    </FormDialog>
  );
}
