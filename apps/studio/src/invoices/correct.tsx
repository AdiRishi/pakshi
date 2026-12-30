import {
  AddressField,
  CheckField,
  CountryField,
  Dialog,
  FormDialog,
  Loaded,
  LongTextField,
  SelectField,
  TextField,
  TextLink,
  toast,
  useForm,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { refreshShopAndMoney } from "../money/data.ts";
import { SecondStep } from "../money/second-step.tsx";
import { atFields } from "../saving/refused.ts";
import { invoiceQuery, type Invoice } from "./data.ts";
import { words } from "./words.ts";

interface CorrectProps {
  invoice: Invoice;
  onClose: () => void;
}

/** Staff say who the buyer is and where, and a new invoice takes the place of the wrong one. */
export function CorrectInvoice(props: CorrectProps) {
  const { invoice, onClose } = props;
  const text = useWords(words);
  const query = useQuery({
    ...ask("money.prepare_correction", { payment: invoice.sourceId }),
    gcTime: 0,
    // Only the invoice page should refresh. The draft and its retries belong to this document.
    staleTime: "static",
  });
  if (!query.data)
    return (
      <Dialog isOpen onOpenChange={onClose} title={text.correctTitle(invoice.number)}>
        <Loaded from={query}>{() => null}</Loaded>
      </Dialog>
    );
  const { number, buyer, country, regions } = query.data;
  if (number !== invoice.number || buyer.kind === "business") return <Replacement {...props} />;
  return (
    <SecondStep onClose={onClose}>
      <Correction {...props} buyer={buyer} country={country} regions={regions} />
    </SecondStep>
  );
}

function Replacement({ invoice, onClose }: CorrectProps) {
  const text = useWords(words);
  const replacement = useQuery({
    ...invoiceQuery(invoice.id),
    enabled: !invoice.isReplaced,
    staleTime: 0,
    select: ({ isReplaced, related }) =>
      isReplaced ? related.findLast(({ kind }) => kind === "invoice") : undefined,
  });
  return (
    <Dialog isOpen onOpenChange={onClose} title={text.alreadyCorrected(invoice.number)}>
      <Loaded from={replacement}>
        {({ id, number }) => (
          <TextLink link={<Link to="/payments/invoices/$id" params={{ id }} />}>
            {text.openReplacement(number)}
          </TextLink>
        )}
      </Loaded>
    </Dialog>
  );
}

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };

type Prepared = Answer<"money.prepare_correction">;

function Correction({
  invoice,
  buyer: initial,
  country,
  regions,
  onClose,
}: CorrectProps &
  Pick<Prepared, "country" | "regions"> & {
    buyer: Extract<Prepared["buyer"], { kind: "individual" }>;
  }) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const { sourceId: payment, number } = invoice;
  const [submittedId, setSubmittedId] = useState<string>();
  const form = useForm({
    saved: { ...initial, reason: "" },
    required: ["name", "reason"],
    save: ({ reason, ...buyer }) =>
      atFields(async () => {
        const once = submittedId ?? crypto.randomUUID();
        setSubmittedId(once);
        const { id, ...issued } = await api.call("money.correct_invoice", {
          buyer,
          reason,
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
  // After a lost reply the replacement may be ours. Retry with the same request ID to find out.
  if (invoice.isReplaced && !submittedId)
    return <Replacement invoice={invoice} onClose={onClose} />;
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
