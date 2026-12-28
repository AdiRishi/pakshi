import { dayOf } from "@repo/definition/values";
import {
  AddressField,
  CheckField,
  CountryField,
  DateField,
  Dialog,
  FieldRow,
  FormDialog,
  Loaded,
  SelectField,
  TextField,
  toast,
  useForm,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../../api.ts";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useClock } from "../../shell/site.ts";
import type { Payment } from "../data.ts";
import { useBuyerName, useMoney } from "../names.ts";
import { words as paymentWords } from "../payment-words.ts";
import { words } from "./words.ts";

interface RecordProps {
  payment: Payment;
  onClose: () => void;
}

type Record = Question<"money.record">;
type Place = NonNullable<Record["buyer"]>["place"];

/** Staff have the money for an open payment, and say how it came. */
export function RecordMoney(props: RecordProps) {
  const text = useWords(words);
  const query = useQuery({
    ...ask("money.prepare_record", { payment: props.payment.id }),
    gcTime: 0,
    // Another answer would change the questions while somebody fills them in.
    staleTime: Infinity,
  });
  if (query.data) return <RecordForm {...props} prepared={query.data} />;
  return (
    <Dialog isOpen onOpenChange={props.onClose} title={text.recordTitle(props.payment.title)}>
      <Loaded from={query}>{() => null}</Loaded>
    </Dialog>
  );
}

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "" };

function RecordForm({
  payment,
  prepared: { missing, place, unsureAt },
  onClose,
}: RecordProps & { prepared: Answer<"money.prepare_record"> }) {
  const text = useWords(words);
  const { timeZone } = useClock();
  const money = useMoney();
  const name = useBuyerName()(payment.buyer);
  const today = dayOf(useNow(), timeZone);
  const asksPlace = missing !== null && (missing.region || missing.address);
  const { attempts } = payment;
  const ofPayment = useWords(paymentWords);
  const form = useForm<{
    checked: boolean;
    way: Record["way"] | null;
    day: string | null;
    name: string;
    place: Place;
    withheld: boolean;
  }>({
    saved: {
      checked: false,
      way: "cash",
      day: today,
      name: "",
      place: place ?? { ...nowhere, country: missing?.country ?? "" },
      withheld: false,
    },
    required: ["way", "day", ...(missing?.name ? (["name"] as const) : [])],
    save: ({ way, day, checked, ...buyer }) =>
      atFields(async () => {
        if (!way || day === null) return;
        await api.call("money.record", {
          payment: payment.id,
          way,
          day,
          buyer: missing && buyer,
          checked,
        });
        toast.success(text.recordDone);
        onClose();
      }),
  });
  const { values } = form;
  const checked = form.field("checked");
  // The Runtime asks for this once the provider doesn't answer, which can be after this has opened.
  const asksToCheck = unsureAt !== null || checked.value || checked.error !== undefined;
  const silent = asksToCheck
    ? (unsureAt ?? attempts.at(-1)?.provider ?? ofPayment.theProvider)
    : null;
  const chooseCountry = (country: string) => form.change("place", { ...nowhere, country });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.recordTitle(payment.title)}
      description={text.recordHelp}
      submit={text.record}
      needsPerson={{
        kind: "charge",
        consequence: text.recordWhy(money(payment.amount), name, payment.buyer.email !== null),
      }}
    >
      <FieldRow>
        <SelectField
          label={text.way}
          choices={(["cash", "transfer", "other"] as const).map((value) => ({
            value,
            label: text.ways[value],
          }))}
          {...form.field("way")}
        />
        <DateField label={text.day} hint={text.dayHint} max={today} {...form.field("day")} />
      </FieldRow>
      {silent !== null && (
        <CheckField
          label={ofPayment.checked(silent)}
          hint={ofPayment.checkedHint(silent)}
          {...checked}
        />
      )}
      {missing?.name && (
        <TextField label={text.buyerName} hint={text.onInvoice} {...form.field("name")} />
      )}
      {asksPlace && (!missing.address || values.withheld) && (
        <CountryField
          label={text.where}
          value={values.place.country}
          onChange={chooseCountry}
          isRequired
        />
      )}
      {missing?.region && values.place.country === missing.country && (
        <SelectField
          label={text.region}
          hint={text.regionWhy}
          choices={missing.regions.map(({ code, name: label }) => ({ value: code, label }))}
          {...form.field("place")}
          value={values.place.region || null}
          onChange={(region) => form.change("place", { ...values.place, region: region ?? "" })}
          isRequired
        />
      )}
      {missing?.address && !values.withheld && (
        <AddressField label={text.address} {...form.field("place")} isRequired />
      )}
      {missing?.address && <CheckField label={text.withheld} {...form.field("withheld")} />}
    </FormDialog>
  );
}
