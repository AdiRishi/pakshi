import {
  Button,
  type Choice,
  GroupField,
  NumberField,
  SelectField,
  TextLink,
  type useForm,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { useWords } from "../../i18n/words.ts";
import type { Couriers } from "../../shop/couriers/data.ts";
import type { Values } from "./delivery-form.ts";
import { ServiceDialog } from "./service-dialog.tsx";
import { words } from "./words.ts";

interface CarrierFieldProps {
  form: ReturnType<typeof useForm<Values>>;
  couriers: Couriers;
  currency: string;
  countries: readonly string[];
  /** Where parcels can leave from. */
  locations: readonly Choice[];
}

/** Which service of a courier brings it, in which box and from where. */
export function CarrierField({
  form,
  couriers,
  currency,
  countries,
  locations,
}: CarrierFieldProps) {
  const text = useWords(words);
  const [isAsking, setIsAsking] = useState(false);
  const { values, change } = form;
  const { couriers: all, sender, boxes } = couriers;
  const courier = all.find(({ id }) => id === values.courier);
  const isReady = sender !== null && boxes.length > 0;
  return (
    <>
      <SelectField
        label={text.courier}
        isLabelHidden
        none={text.noCourier}
        choices={all.map(({ id, title }) => ({ value: id, label: title }))}
        hint={text.courierHint}
        {...form.field("courier")}
        onChange={(chosen) => {
          change("courier", chosen);
          change("service", "");
          if (!chosen) change("location", null);
          if (chosen && !values.box) change("box", boxes[0]?.id ?? null);
        }}
      />
      {courier && !isReady && (
        <p className="text-pretty">
          {text.setUpFirst(courier.title)}{" "}
          <TextLink link={<Link to="/settings/delivery/courier" />}>{text.setUp}</TextLink>
        </p>
      )}
      {courier && isReady && (
        <>
          <SelectField
            label={text.box}
            hint={text.boxHint}
            choices={boxes.map(({ id, name }) => ({ value: id, label: name }))}
            {...form.field("box")}
          />
          <NumberField
            label={text.gramsWithout}
            hint={text.gramsWithoutHint}
            min={1}
            unit="g"
            {...form.field("gramsWithout")}
          />
          <GroupField
            label={text.service}
            hint={text.serviceHint(courier.title)}
            {...form.field("service")}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {values.service && <span className="font-medium">{values.service}</span>}
              <Button
                label={values.service ? text.otherService : text.chooseService}
                isDisabled={!values.box}
                onAction={() => setIsAsking(true)}
              />
            </div>
          </GroupField>
          {(locations.length > 1 || values.location) && (
            <SelectField
              label={text.leavesFrom}
              hint={text.leavesHint}
              none={text.senderAddress}
              choices={locations}
              {...form.field("location")}
            />
          )}
          <ServiceDialog
            isOpen={isAsking}
            onOpenChange={setIsAsking}
            courier={courier}
            box={values.box ?? ""}
            location={values.location}
            currency={currency}
            countries={countries}
            sender={sender}
            onChoose={(service) => change("service", service)}
          />
        </>
      )}
    </>
  );
}
