import {
  AddressField,
  CheckField,
  CountryField,
  FormDialog,
  LongTextField,
  SelectField,
  TextField,
  toast,
  useForm,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { refreshShopAndMoney } from "../money/data.ts";
import { SecondStep } from "../money/second-step.tsx";
import { atFields } from "../saving/refused.ts";
import { words } from "./words.ts";

interface CorrectProps {
  payment: string;
  onClose: () => void;
}

/** Staff say who the buyer is and where, and a new invoice takes the place of the wrong one. */
export function CorrectInvoice(props: CorrectProps) {
  const { data } = useQuery({
    ...ask("money.prepare_correction", { payment: props.payment }),
    gcTime: 0,
  });
  return (
    data && (
      <SecondStep onClose={props.onClose}>
        <Correction {...props} prepared={data} />
      </SecondStep>
    )
  );
}

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };

function Correction({
  payment,
  prepared: { number, name, place, country, regions },
  onClose,
}: CorrectProps & { prepared: Answer<"money.prepare_correction"> }) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  // It names this correction, so that a second try after a lost answer finds the same one.
  const [once] = useState(() => crypto.randomUUID());
  const form = useForm<Omit<Question<"money.correct_invoice">, "payment" | "number" | "once">>({
    saved: { name, place, withheld: !place.line1, reason: "" },
    required: ["name", "reason"],
    save: (values) =>
      atFields(async () => {
        const { id, ...issued } = await api.call("money.correct_invoice", {
          ...values,
          payment,
          number,
          once,
        });
        await refreshShopAndMoney(client);
        if (issued.colleague === null) toast.success(text.corrected(issued.number));
        else toast.info(text.wasCorrected(issued.colleague), { description: text.wasCorrectedWhy });
        onClose();
        await navigate({ to: "/payments/invoices/$id", params: { id } });
      }),
  });
  const { place: chosen, withheld } = form.values;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.correctTitle(number)}
      submit={text.correctConfirm}
      needsPerson={{ kind: "refund", consequence: text.correctWhy }}
    >
      <TextField label={text.buyer} {...form.field("name")} />
      {withheld ? (
        <>
          <CountryField
            label={text.where}
            value={chosen.country}
            onChange={(next) => form.change("place", { ...nowhere, country: next })}
            isRequired
          />
          {chosen.country === country && regions.length > 0 && (
            <SelectField
              label={text.region}
              hint={text.regionWhy}
              choices={regions.map(({ code, name: label }) => ({ value: code, label }))}
              {...form.field("place")}
              value={chosen.region || null}
              onChange={(region) => form.change("place", { ...chosen, region: region ?? "" })}
              isRequired
            />
          )}
        </>
      ) : (
        <AddressField label={text.address} {...form.field("place")} isRequired />
      )}
      <CheckField label={text.withheld} {...form.field("withheld")} />
      <LongTextField
        label={text.reason}
        hint={text.reasonHint}
        maxLength={300}
        rows={2}
        {...form.field("reason")}
      />
    </FormDialog>
  );
}
