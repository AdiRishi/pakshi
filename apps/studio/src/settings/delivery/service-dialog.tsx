import { type Place, placeIn } from "@repo/addresses";
import { AddressField, Button, FormDialog, NumberField, useForm, useFormat } from "@repo/ui";
import { useState } from "react";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import type { Courier, Couriers } from "../../shop/couriers/data.ts";
import { words } from "./words.ts";

interface ServiceDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  courier: Courier;
  box: string;
  location: string | null;
  /** What buyers of this market pay in. */
  currency: string;
  countries: readonly string[];
  sender: NonNullable<Couriers["sender"]>;
  onChoose: (service: string) => void;
}

interface Sample {
  to: Place;
  grams: number | null;
}

/** Asks a courier what it would do with one parcel. Its services have no other list. */
export function ServiceDialog({
  isOpen,
  onOpenChange,
  courier,
  box,
  location,
  currency,
  countries,
  sender,
  onChoose,
}: ServiceDialogProps) {
  const text = useWords(words);
  const { money } = useFormat();
  const [services, setServices] = useState<Answer<"couriers.services">>();
  const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };
  const form = useForm<Sample>({
    saved: {
      to: countries.includes(sender.country)
        ? placeIn(sender)
        : { ...nowhere, country: countries[0] ?? "" },
      grams: 1000,
    },
    required: ["grams"],
    save: async ({ to, grams }) => {
      setServices(undefined);
      setServices(
        await api.call("couriers.services", {
          courier: courier.id,
          box,
          location,
          to,
          grams: grams ?? 0,
        }),
      );
    },
  });
  const close = (isStillOpen: boolean) => {
    if (!isStillOpen) setServices(undefined);
    onOpenChange(isStillOpen);
  };
  return (
    <FormDialog
      form={form}
      isOpen={isOpen}
      onOpenChange={close}
      title={text.servicesOf(courier.title)}
      description={text.sampleWhy}
      submit={text.askFor(courier.title)}
    >
      <AddressField label={text.sampleTo} countries={countries} {...form.field("to")} isRequired />
      <NumberField label={text.sampleWeight} unit="g" min={1} {...form.field("grams")} />
      <div aria-live="polite">
        {services && !services.length && <p>{text.noServices(courier.title)}</p>}
        {services && services.length > 0 && (
          <ul
            aria-label={text.servicesOf(courier.title)}
            className="border-border divide-border divide-y border-y"
          >
            {services.map(({ service, price, days }) => {
              const fits = price.$money[1] === currency;
              return (
                <li
                  key={`${service} ${price.$money.join(" ")}`}
                  className="flex items-center justify-between gap-4 py-2.5"
                >
                  <span className="min-w-0">
                    <span className="block font-medium wrap-anywhere">{service}</span>
                    <span className="text-muted-foreground block">
                      {[
                        text.costsYou(money(...price.$money)),
                        days !== null && text.takesDays(days),
                        !fits && text.otherCurrency(currency),
                      ]
                        .filter(Boolean)
                        .join(". ")}
                    </span>
                  </span>
                  <Button
                    label={text.choose}
                    about={service}
                    isDisabled={!fits}
                    onAction={() => {
                      onChoose(service);
                      close(false);
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </FormDialog>
  );
}
