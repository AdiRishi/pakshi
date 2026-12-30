import { StaffRefusal } from "@repo/staff-client";
import {
  AddressField,
  CheckField,
  CountryField,
  Dialog,
  FormDialog,
  Loaded,
  LongTextField,
  Notice,
  RadioField,
  SelectField,
  TextField,
  TextLink,
  toast,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { refreshShopAndMoney } from "../money/data.ts";
import { SecondStep } from "../money/second-step.tsx";
import { atFields } from "../saving/refused.ts";
import { CompanyFields } from "./company-fields.tsx";
import { buyerOf, companyOf, mistakeIn, numbersOf, registeredIn, type Company } from "./company.ts";
import { invoiceQuery, replacementOf, type Invoice } from "./data.ts";
import { useLeft } from "./left.ts";
import { words } from "./words.ts";

interface CorrectProps {
  invoice: Invoice;
  onClose: () => void;
}

/** Staff say who the buyer is and where, and a new invoice takes the place of the wrong one. */
export const CorrectInvoice = (props: CorrectProps) =>
  props.invoice.source === "shop" ? (
    <ShopCorrection {...props} />
  ) : (
    <PaymentCorrection {...props} />
  );

function ShopCorrection(props: CorrectProps) {
  // Somebody else can have corrected it since this page was read.
  useQuery({ ...invoiceQuery(props.invoice.id), staleTime: 0 });
  return (
    <SecondStep onClose={props.onClose}>
      <Correction {...props} />
    </SecondStep>
  );
}

function PaymentCorrection(props: CorrectProps) {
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
  if (number !== invoice.number) return <Replacement {...props} />;
  return (
    <SecondStep onClose={onClose}>
      <Correction
        {...props}
        {...(buyer.kind === "individual" && { person: { ...buyer, home: country, regions } })}
      />
    </SecondStep>
  );
}

function Replacement({ invoice, onClose }: CorrectProps) {
  const text = useWords(words);
  const replacement = useQuery({
    ...invoiceQuery(invoice.id),
    enabled: !invoice.isReplaced,
    staleTime: 0,
    select: replacementOf,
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

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "", country: "" };

type Prepared = Answer<"money.prepare_correction">;
type Person = Extract<Prepared["buyer"], { kind: "individual" }> & {
  /** Where the seller is, whose tax can depend on the region of the buyer. */
  readonly home: string;
  readonly regions: Prepared["regions"];
};
type Correct = Omit<Question<"money.correct_invoice">, "payment">;

interface Values extends Pick<Person, "name" | "place" | "withheld"> {
  kind: Correct["buyer"]["kind"];
  company: Company;
  reason: string;
}

async function issue({ source, sourceId }: Invoice, { buyer, ...correction }: Correct) {
  if (source !== "shop" || buyer.kind === "individual")
    return api.call("money.correct_invoice", { payment: sourceId, buyer, ...correction });
  const asked = { id: sourceId, buyer, ...correction };
  const { invoice } = await api.call("orders.correct_invoice", asked);
  return { ...invoice, colleague: null };
}

/** After these, the Runtime has looked at the correction and issued nothing under its name. */
const decided: readonly StaffRefusal["code"][] = ["invalid", "condition", "not_found"];

interface CorrectionProps extends CorrectProps {
  /** For an invoice that can go on naming a person. Otherwise it can only name a company. */
  person?: Person;
}

function Correction({ invoice, person, onClose }: CorrectionProps) {
  const text = useWords(words);
  const { texts } = useUi();
  const { money } = useFormat();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { number, document } = invoice;
  const left = useLeft(invoice);
  // It names this correction until the dialog closes, so a retry finds what the first try issued.
  const [once] = useState(() => crypto.randomUUID());
  const [isUnanswered, setIsUnanswered] = useState(false);
  const form = useForm<Values>({
    saved: {
      kind: person ? "individual" : "business",
      name: person?.name ?? "",
      place: person?.place ?? nowhere,
      withheld: person?.withheld ?? false,
      company: companyOf(document.buyer, document.place.country),
      reason: "",
    },
    required: ({ kind }) => (kind === "individual" ? ["name", "reason"] : ["reason"]),
    check: ({ kind, company }) => {
      if (kind === "individual") return {};
      const { place } = registeredIn(company);
      return {
        "company.name": company.name.trim() ? undefined : texts.form.missing,
        ...Object.fromEntries(
          numbersOf(company).map((one) => {
            const mistake = mistakeIn(one, place);
            const says =
              mistake === "missing"
                ? texts.form.missing
                : mistake && text.numberMistakes[mistake](one.name);
            return [`company.numbers.${one.name}`, says];
          }),
        ),
      };
    },
    save: async ({ kind, company, reason, ...typed }) => {
      const buyer = kind === "business" ? buyerOf(company) : { kind, ...typed };
      if (hashKey([buyer]) === hashKey([document.buyer])) return { problem: text.sameCompany };
      return atFields(async () => {
        try {
          const correction = { number, buyer, reason: reason.trim(), once };
          const { id, ...issued } = await issue(invoice, correction);
          await refreshShopAndMoney(client);
          if (issued.colleague === null) toast.success(text.corrected(issued.number));
          else
            toast.info(text.wasCorrected(issued.colleague), { description: text.wasCorrectedWhy });
          onClose();
          await navigate({ to: "/payments/invoices/$id", params: { id } });
        } catch (error) {
          const isRefused = error instanceof StaffRefusal;
          if (!isRefused) setIsUnanswered(true);
          else if (decided.includes(error.code)) setIsUnanswered(false);
          // Nobody waits for the page while the connection is gone.
          if (!isRefused || error.code === "condition")
            refreshShopAndMoney(client).catch(reportError);
          throw error;
        }
      });
    },
  });
  // While nobody knows the answer, the replacement may be ours. Only a retry says so.
  if (invoice.isReplaced && !isUnanswered && !form.isSaving)
    return <Replacement invoice={invoice} onClose={onClose} />;
  const { kind } = form.values;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={
        person || document.buyer.kind === "business"
          ? text.correctTitle(number)
          : text.billCompanyTitle(number)
      }
      submit={isUnanswered ? text.tryAgain : text.correctConfirm}
      needsPerson={{
        kind: "refund",
        consequence:
          kind === "individual"
            ? text.correctWhy
            : text.companyWhy(
                number,
                left ? money(left, document.currency) : undefined,
                invoice.source === "shop" ? "shop" : "payments",
              ),
      }}
    >
      {isUnanswered ? (
        // An edited retry would get the answer to the first request, so nobody can edit until then.
        <Notice tone="waiting" title={text.unansweredTitle}>
          {text.unansweredWhy(number)}
        </Notice>
      ) : (
        <>
          {person && (
            <RadioField
              label={text.billTo}
              choices={[
                { value: "individual", label: text.toPerson, hint: text.toPersonHint },
                { value: "business", label: text.toCompany, hint: text.toCompanyHint },
              ]}
              {...form.field("kind")}
              onChange={(chosen) => chosen && form.change("kind", chosen)}
            />
          )}
          {person && kind === "individual" ? (
            <PersonFields form={form} person={person} />
          ) : (
            <CompanyFields
              {...form.field("company")}
              mistakeAt={(part) => form.mistakeAt(`company.${part}`)}
            />
          )}
          <LongTextField
            label={text.reason}
            hint={text.reasonHint}
            maxLength={300}
            rows={2}
            {...form.field("reason")}
          />
        </>
      )}
    </FormDialog>
  );
}

interface PersonFieldsProps {
  form: ReturnType<typeof useForm<Values>>;
  person: Person;
}

function PersonFields({ form, person: { home, regions } }: PersonFieldsProps) {
  const text = useWords(words);
  const { place: chosen, withheld } = form.values;
  return (
    <>
      <TextField label={text.buyer} {...form.field("name")} />
      {withheld ? (
        <>
          <CountryField
            label={text.where}
            value={chosen.country}
            onChange={(next) => form.change("place", { ...nowhere, country: next })}
            isRequired
          />
          {chosen.country === home && regions.length > 0 && (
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
    </>
  );
}
