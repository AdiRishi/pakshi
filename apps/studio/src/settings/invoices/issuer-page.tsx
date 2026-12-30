import { StaffRefusal } from "@repo/staff-client";
import {
  AddressField,
  askAndRun,
  CheckField,
  Dialog,
  Failed,
  FieldRow,
  Fields,
  Form,
  Loaded,
  LongTextField,
  Notice,
  NumberField,
  SelectField,
  TextField,
  TimeZoneField,
  useForm,
  useUi,
  type Page as PageOfUi,
} from "@repo/ui";
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Eye } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";

import { api, ask } from "../../api.ts";
import { useSettled } from "../../components/use-settled.ts";
import { usePreviewRoom } from "../../components/use-width.ts";
import { useWords } from "../../i18n/words.ts";
import { Paper } from "../../invoices/paper.tsx";
import { atFields } from "../../saving/refused.ts";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { marketsQuery } from "../delivery/data.ts";
import { taxCountryQuery } from "../tax/data.ts";
import { Clash } from "./clash.tsx";
import { CollectsField } from "./collects-field.tsx";
import { countryQuery, issuersQuery, refreshIssuers, type Issuer, type Law } from "./data.ts";
import {
  everywhereIn,
  isDefaultRegistration,
  expandRegistrations,
  editRegistrations,
  type Registrations,
} from "./registrations.ts";
import { changesBetween, useIssuerFacts, type IssuerFact } from "./use-issuer-facts.ts";
import { inputOf, valuesOf, type Values } from "./values.ts";
import { words } from "./words.ts";

/** A business that isn't registered for the tax collects it nowhere, and has no number. */
const needsNumber = ({ taxNumber }: Law, { places, oneStopShop }: Registrations) =>
  taxNumber.isNeeded && (oneStopShop || places.length > 0);

interface IssuerPageProps {
  /** A new one if it is left out. */
  issuer?: Issuer | undefined;
  /** How many there are besides. */
  others: number;
  /** How many invoices wait until somebody issues them. */
  waiting: number;
  back: ComponentProps<typeof PageOfUi>["back"];
}

/** The form of one business, and beside it an invoice with what stands there now. */
export function IssuerPage({ issuer, others, waiting, back }: IssuerPageProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const hasRoom = usePreviewRoom();
  const [isLooking, setIsLooking] = useState(false);
  /** Whose page opens after saving. A new one gets its ID then. */
  const saved = useRef(issuer?.id);
  const { texts, explain } = useUi();
  const { timeZone } = useSite();
  const factsOf = useIssuerFacts();
  const allFactsOf = (one: Issuer): readonly IssuerFact[] => {
    const { identity, numbers, rest } = factsOf(one);
    const { invoice, credit_note } = one.next;
    return [
      [text.nextInvoice, invoice.number],
      [text.nextCredit, credit_note.number],
      ...identity,
      ...numbers,
      ...rest,
    ];
  };
  // What somebody has before them stays what they compare with, also when the page reads it again.
  const [seen, setSeen] = useState(issuer);
  const [isRefused, setIsRefused] = useState(false);
  const { data: all } = useQuery(issuersQuery);
  const startsSeries = (values: Values) =>
    !issuer ||
    issuer.invoiceFormat !== values.invoiceFormat ||
    issuer.creditFormat !== values.creditFormat ||
    issuer.yearStarts !== values.yearStarts;
  const form = useForm<Values>({
    saved: valuesOf(issuer, timeZone),
    required: (values) => [
      "legalName",
      "invoiceFormat",
      "creditFormat",
      "width",
      "keepsFor",
      "timeZone",
      // A blank counter previews as one, but saving it continues the stored series.
      ...(startsSeries(values) ? (["nextInvoice", "nextCredit"] as const) : []),
    ],
    check: ({ place, taxNumber, otherNumbers, collects }) => {
      const asks = client.getQueryData(countryQuery(place.country).queryKey);
      const places = collects.places.map((one) => one.place);
      return {
        taxNumber:
          asks && needsNumber(asks, collects) && !taxNumber ? texts.form.missing : undefined,
        otherNumbers: asks?.otherNumbers.some((one) => one.isNeeded && !otherNumbers[one.name])
          ? texts.form.missing
          : undefined,
        collects: new Set(places).size < places.length ? text.placeTwice : undefined,
      };
    },
    save: async (values) => {
      const input = inputOf(values);
      if (startsSeries(values)) {
        const numbers = await client
          .query({ ...ask("invoices.preview", input), staleTime: 0, retry: false })
          .catch((error: Error) => ({ problem: explain(error) }));
        if (!isCurrent()) return {};
        if ("problem" in numbers) return numbers;
        let confirmed = false;
        await askAndRun(
          {
            kind: "publish",
            question: text.willBe(numbers.invoice, numbers.credit_note),
            consequence: text.firstWhy(waiting, all?.mayHaveForgotten === true),
            confirm: text.firstConfirm,
          },
          () => {
            confirmed = true;
          },
        );
        if (!confirmed) return {};
      }
      return atFields(async () => {
        try {
          const { id } = await api.call("invoices.save_issuer", {
            id: seen?.id ?? null,
            ...(seen && { expected: { revision: seen.revision, next: seen.next } }),
            ...input,
          });
          saved.current = id;
        } catch (error) {
          if (error instanceof StaffRefusal && error.code === "condition") {
            await refreshIssuers(client);
            setIsRefused(true);
          }
          throw error;
        }
        await refreshIssuers(client);
      });
    },
  });
  if (seen !== issuer && !form.hasChanges && !form.isSaving) setSeen(issuer);
  const missed =
    isRefused && seen && issuer ? changesBetween(allFactsOf(seen), allFactsOf(issuer)) : [];
  const goOn = () => {
    setSeen(issuer);
    setIsRefused(false);
  };
  const { values } = form;
  const { country } = values.place;
  const rules = useQuery({ ...countryQuery(country), enabled: country !== "" });
  const law = rules.data;
  const { shop } = useSite();
  // A shop sells nothing where it collects a tax that nobody knows the rate of.
  const tax = useQuery({
    ...taxCountryQuery(country),
    enabled: country !== "" && shop !== null,
  });
  const isUnknown = shop !== null && tax.data?.isKnown === false;

  const move = useRef<{
    country: string;
    register: boolean;
    status: "loading" | "unknownRates";
  } | null>(null);
  const registeredAtHome = values.collects.places.some(
    (row) => row.place === country || row.place === `${country}-${values.place.region}`,
  );
  const pending = !law ? rules : shop && !tax.data ? tax : undefined;
  const waitingForCountry = country !== "" && country !== issuer?.place.country && !!pending;

  function changeAddress(place: Values["place"]) {
    if (place.country !== country) {
      const { places, oneStopShop } = values.collects;
      move.current = {
        country: place.country,
        register: country === "" || registeredAtHome || move.current?.register === true,
        status: "loading",
      };
      form.change("taxNumber", "");
      form.change("otherNumbers", {});
      if (oneStopShop) {
        form.change(
          "collects",
          editRegistrations(place.country, expandRegistrations(country, values.collects)),
        );
      } else if (!issuer?.collects.some((row) => row.place === country)) {
        const kept = places.filter((row) => row.place !== country || !isDefaultRegistration(row));
        form.change("collects", { places: kept, oneStopShop: false });
      }
    }
    form.change("place", place);
  }

  useLayoutEffect(() => {
    if (move.current?.country !== country) {
      move.current = null;
      return;
    }
    if (move.current.status === "unknownRates") {
      if (registeredAtHome) move.current = null;
      return;
    }
    if (!law || pending) return;
    const { register } = move.current;
    move.current =
      register && isUnknown && !registeredAtHome
        ? { country, register, status: "unknownRates" }
        : null;
    form.change("taxNumberName", law.taxNumber.name);
    form.change("otherNumbers", Object.fromEntries(law.otherNumbers.map(({ name }) => [name, ""])));
    form.change("yearStarts", law.yearStarts);
    form.change("keepsFor", law.keepsFor);
    const { places } = values.collects;
    if (register && !isUnknown && !places.some((row) => row.place.slice(0, 2) === country))
      form.change("collects", { ...values.collects, places: [...places, everywhereIn(country)] });
    if (!values.invoiceFormat) form.change("invoiceFormat", law.invoiceFormat);
    if (!values.creditFormat) form.change("creditFormat", law.creditFormat);
  });

  const missingCounter = values.nextInvoice === null || values.nextCredit === null;
  const { preview, isCurrent } = usePreview(values, law !== undefined && !missingCounter);
  const paper =
    !country || missingCounter ? (
      <p className="text-muted-foreground">{country ? text.enterNumbers : text.chooseCountry}</p>
    ) : (
      <Loaded from={preview}>
        {(example) => (
          <div className="relative">
            <Paper html={example.html} title={text.preview} />
            {preview.isPlaceholderData && (
              <output className="bg-background rounded-ui shadow-ui absolute inset-x-0 top-0 mx-auto w-fit -translate-y-1/2 px-2 py-1 text-xs">
                {text.updating}
              </output>
            )}
          </div>
        )}
      </Loaded>
    );

  return (
    <Page
      title={issuer ? text.editTitle(issuer.legalName) : others > 0 ? text.newOne : text.title}
      {...(back && { back })}
      facts={others === 0 || issuer?.isMain ? text.why : text.whyOther}
      actions={
        hasRoom
          ? []
          : [{ label: text.see, icon: <Eye aria-hidden />, onAction: () => setIsLooking(true) }]
      }
      saving={{
        done: text.saved,
        ...(issuer &&
          waiting > 0 && {
            needsPerson: { kind: "publish", consequence: text.issuesNow(waiting) },
          }),
        onSaved: () => {
          const id = saved.current;
          const link =
            others > 0 && id
              ? ({ to: "/settings/invoices/$id", params: { id } } as const)
              : ({ to: "/settings/invoices" } as const);
          navigate({ ...link, ignoreBlocker: true }).catch(reportError);
        },
      }}
      preview={hasRoom ? paper : null}
    >
      {waiting > 0 && (
        <Notice tone="waiting" title={text.waiting(waiting)}>
          {text.waitingWhy}
        </Notice>
      )}
      <Form form={{ ...form, isReceiving: waitingForCountry }}>
        <Fields title={text.who}>
          <AddressField
            label={text.address}
            hint={text.addressHint}
            {...form.field("place")}
            onChange={changeAddress}
            isRequired
          />
          {waitingForCountry && pending?.error && (
            <Failed
              error={pending.error}
              onRetry={async () => {
                await pending.refetch();
              }}
            />
          )}
          {law && <Names form={form} law={law} />}
          {law?.asksBuyersFor && (
            <p className="text-muted-foreground">{text.asksBuyers[law.asksBuyersFor]}</p>
          )}
          {law?.hasSeveralCurrencies && (
            <p className="text-muted-foreground">{text.otherCurrency}</p>
          )}
        </Fields>
        {law && (
          <>
            <Numbers form={form} law={law} issuer={issuer} example={preview.data} />
            <Keeping form={form} law={law} hasOthers={others > 0} />
            <Collecting form={form} home={country} isUnknown={isUnknown} />
          </>
        )}
      </Form>
      <Clash changes={missed} onSeen={goOn} />
      <Dialog isOpen={isLooking} onOpenChange={setIsLooking} title={text.preview} isWide>
        {paper}
      </Dialog>
    </Page>
  );
}

function numbering({ issuer, next }: ReturnType<typeof inputOf>) {
  return hashKey([
    issuer.invoiceFormat,
    issuer.creditFormat,
    issuer.yearStarts,
    issuer.timeZone,
    issuer.width,
    next,
  ]);
}

function usePreview(values: Values, enabled: boolean) {
  const input = inputOf(values);
  const query = ask("invoices.preview", input);
  const key = hashKey(query.queryKey);
  const settled = useSettled(key);
  const preview = useQuery({
    ...query,
    enabled: enabled && settled === key,
    placeholderData: (previous, last) => {
      const before = last?.queryKey[1];
      return before && typeof before !== "string" && numbering(before) === numbering(input)
        ? previous
        : undefined;
    },
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const current = useRef<string | null>(null);
  useLayoutEffect(() => {
    current.current = key;
    return () => {
      current.current = null;
    };
  }, [key]);
  return { preview, isCurrent: () => current.current === key };
}

type IssuerFormOf = ReturnType<typeof useForm<Values>>;
interface PartProps {
  form: IssuerFormOf;
  law: Law;
}

function Names({ form, law }: PartProps) {
  const text = useWords(words);
  const { values } = form;
  const { example } = law.taxNumber;
  const isNeeded = needsNumber(law, values.collects);
  const others = form.field("otherNumbers");
  const asked = new Map(law.otherNumbers.map((one) => [one.name, one]));
  return (
    <>
      <TextField label={text.legalName} hint={text.legalNameHint} {...form.field("legalName")} />
      {(law.legalForm !== null || values.legalForm !== "") && (
        <TextField
          label={text.legalForm}
          hint={text.legalFormHint(law.legalForm ?? "")}
          {...form.field("legalForm")}
        />
      )}
      <FieldRow>
        {example === null && <TextField label={text.numberName} {...form.field("taxNumberName")} />}
        <TextField
          label={example === null ? text.taxNumber : values.taxNumberName}
          hint={text.taxNumberHint(example, isNeeded)}
          {...form.field("taxNumber")}
          isRequired={isNeeded}
        />
      </FieldRow>
      {Object.entries(others.value).map(([name, number]) => (
        <TextField
          key={name}
          label={name}
          hint={asked.has(name) ? text.otherHint(asked.get(name)?.example ?? "") : undefined}
          isRequired={asked.get(name)?.isNeeded ?? false}
          value={number}
          error={asked.get(name)?.isNeeded && !number ? others.error : undefined}
          onChange={(next) => others.onChange({ ...others.value, [name]: next })}
        />
      ))}
      <LongTextField
        label={text.footer}
        hint={text.footerHint}
        rows={2}
        {...form.field("footer")}
      />
    </>
  );
}

interface NumbersProps extends PartProps {
  issuer: Issuer | undefined;
  example: { readonly invoice: string; readonly credit_note: string } | undefined;
}

function Numbers({ form, law, issuer, example }: NumbersProps) {
  const text = useWords(words);
  const { language } = useUi();
  const monthName = new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" });
  const months = Array.from({ length: 12 }, (_, index) => ({
    value: String(index + 1),
    label: monthName.format(Date.UTC(2026, index, 1)),
  }));
  const year = form.field("yearStarts");
  const hint = [text.formatHint, law.numberLength !== null && text.longest(law.numberLength)]
    .filter(Boolean)
    .join(" ");
  // Another beginning makes other numbers, and nobody has any of those yet.
  const lowest = (kind: "invoice" | "credit_note", format: "invoiceFormat" | "creditFormat") => {
    const next = issuer?.next[kind];
    return next?.hasBegun && issuer?.[format] === form.values[format] ? next.count : 1;
  };
  const [invoices, credits] = [
    lowest("invoice", "invoiceFormat"),
    lowest("credit_note", "creditFormat"),
  ];
  return (
    <Fields title={text.numbers} description={text.numbersWhy}>
      <FieldRow>
        <TextField label={text.invoiceFormat} hint={hint} {...form.field("invoiceFormat")} />
        <NumberField
          label={text.nextInvoice}
          hint={invoices > 1 ? text.onlyHigher : text.nextHint}
          min={invoices}
          {...form.field("nextInvoice")}
        />
      </FieldRow>
      <FieldRow>
        <TextField label={text.creditFormat} {...form.field("creditFormat")} />
        <NumberField label={text.nextCredit} min={credits} {...form.field("nextCredit")} />
      </FieldRow>
      <FieldRow>
        <NumberField
          label={text.width}
          hint={text.widthHint}
          min={1}
          max={10}
          {...form.field("width")}
        />
        <SelectField
          label={text.yearStarts}
          choices={months}
          {...year}
          value={String(year.value)}
          onChange={(month) => month && year.onChange(Number(month))}
        />
      </FieldRow>
      <TimeZoneField label={text.timeZone} hint={text.timeZoneHint} {...form.field("timeZone")} />
      {example && <output>{text.willBe(example.invoice, example.credit_note)}</output>}
    </Fields>
  );
}

function Keeping({ form, law, hasOthers }: PartProps & { hasOthers: boolean }) {
  const text = useWords(words);
  return (
    <Fields title={text.keeping} description={text.keepingWhy}>
      <NumberField
        label={text.keepsFor}
        hint={law.isKnown ? text.keepsHint(law.keepsFor) : text.keepsUnknown}
        unit={text.years}
        min={law.isKnown ? law.keepsFor : 1}
        {...form.field("keepsFor")}
      />
      {hasOthers && (
        <CheckField label={text.isMain} hint={text.isMainHint} {...form.field("isMain")} />
      )}
    </Fields>
  );
}

/** Only a shop sends something to another place. A payment counts where the business is. */
interface CollectingProps {
  form: IssuerFormOf;
  home: string;
  isUnknown: boolean;
}

function Collecting({ form, home, isUnknown }: CollectingProps) {
  const { shop } = useSite();
  const { data: markets = [] } = useQuery({ ...marketsQuery, enabled: shop !== null });
  if (!shop) return null;
  return (
    <CollectsField
      field={form.field("collects")}
      currencies={[shop.currency, ...markets.map(({ currency }) => currency)]}
      home={home}
      isUnknown={isUnknown}
    />
  );
}
