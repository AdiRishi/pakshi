import {
  AddressField,
  CheckField,
  Dialog,
  FieldRow,
  Fields,
  Form,
  Loading,
  LongTextField,
  Notice,
  NumberField,
  SelectField,
  TextField,
  TimeZoneField,
  toast,
  useForm,
  useUi,
  type Page as PageOfUi,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Eye, Plus } from "lucide-react";
import { useDeferredValue, useState, type ComponentProps } from "react";

import { api, ask, type Question } from "../../api.ts";
import { useSettled } from "../../components/use-settled.ts";
import { usePreviewRoom } from "../../components/use-width.ts";
import { useWords } from "../../i18n/words.ts";
import { Paper } from "../../invoices/paper.tsx";
import { atFields } from "../../saving/refused.ts";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { taxCountryQuery } from "../tax/data.ts";
import { CollectsField } from "./collects-field.tsx";
import {
  countryQuery,
  issuersQuery,
  type Collects,
  type Issuer,
  type IssuerForm,
  type Law,
} from "./data.ts";
import { words } from "./words.ts";

interface Values extends Omit<IssuerForm, "otherNumbers" | "keepsFor" | "width"> {
  /** By their names. The law of the country says which there are, and an older one can have others. */
  otherNumbers: Readonly<Record<string, string>>;
  width: number | null;
  keepsFor: number | null;
  nextInvoice: number | null;
  nextCredit: number | null;
}

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "", country: "" };

const valuesOf = (issuer: Issuer | undefined, timeZone: string): Values => ({
  place: issuer?.place ?? nowhere,
  legalName: issuer?.legalName ?? "",
  legalForm: issuer?.legalForm ?? "",
  timeZone: issuer?.timeZone ?? timeZone,
  taxNumberName: issuer?.taxNumberName ?? "",
  taxNumber: issuer?.taxNumber ?? "",
  otherNumbers: Object.fromEntries(
    issuer?.otherNumbers.map(({ name, number }) => [name, number]) ?? [],
  ),
  footer: issuer?.footer ?? "",
  invoiceFormat: issuer?.invoiceFormat ?? "",
  creditFormat: issuer?.creditFormat ?? "",
  width: issuer?.width ?? 4,
  yearStarts: issuer?.yearStarts ?? 1,
  keepsFor: issuer?.keepsFor ?? null,
  isMain: issuer?.isMain ?? false,
  collects: issuer?.collects ?? [],
  nextInvoice: issuer?.next.invoice.count ?? 1,
  nextCredit: issuer?.next.credit_note.count ?? 1,
});

/** What the server takes. */
const inputOf = ({
  otherNumbers,
  width,
  keepsFor,
  nextInvoice,
  nextCredit,
  ...values
}: Values): Question<"invoices.preview"> => ({
  issuer: {
    ...values,
    width: width ?? 0,
    keepsFor: keepsFor ?? 0,
    otherNumbers: Object.entries(otherNumbers).map(([name, number]) => ({ name, number })),
  },
  next: { invoice: nextInvoice, credit_note: nextCredit },
});

/** A business that isn't registered for the tax collects it nowhere, and has no number. */
const needsNumber = ({ taxNumber }: Law, collects: readonly Collects[]) =>
  taxNumber.isNeeded && collects.length > 0;

const everywhereIn = (country: string): Collects => ({
  place: country,
  ratesOf: { country, region: "" },
  goodsUpTo: null,
  taxNumber: null,
});

interface IssuerPageProps {
  /** A new one if it is left out. */
  issuer?: Issuer | undefined;
  /** How many there are besides. */
  others: number;
  /** How many invoices wait until somebody issues them. */
  waiting: number;
  back: ComponentProps<typeof PageOfUi>["back"];
}

/** One business: its names and numbers, and beside them an invoice of it. */
export function IssuerPage({ issuer, others, waiting, back }: IssuerPageProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const hasRoom = usePreviewRoom();
  const [isLooking, setIsLooking] = useState(false);
  const refresh = () =>
    client.invalidateQueries({
      predicate: ({ queryKey }) =>
        String(queryKey[0]).startsWith("invoices.") || queryKey[0] === "attention.list",
    });

  const { texts } = useUi();
  const { timeZone } = useSite();
  const form = useForm<Values>({
    saved: valuesOf(issuer, timeZone),
    required: ["legalName", "invoiceFormat", "creditFormat", "width", "keepsFor", "timeZone"],
    check: ({ place, taxNumber, otherNumbers, collects }) => {
      const asks = client.getQueryData(countryQuery(place.country).queryKey);
      const places = collects.map((one) => one.place);
      return {
        taxNumber:
          asks && needsNumber(asks, collects) && !taxNumber ? texts.form.missing : undefined,
        otherNumbers: asks?.otherNumbers.some((one) => one.isNeeded && !otherNumbers[one.name])
          ? texts.form.missing
          : undefined,
        collects: new Set(places).size < places.length ? text.placeTwice : undefined,
      };
    },
    save: (values) =>
      atFields(async () => {
        await api.call("invoices.save_issuer", { id: issuer?.id ?? null, ...inputOf(values) });
        await refresh();
      }),
  });
  const { values } = form;
  const { country } = values.place;
  const { data: law } = useQuery({ ...countryQuery(country), enabled: country !== "" });
  const { shop } = useSite();
  // A shop sells nothing where it collects a tax that nobody knows the rate of.
  const { data: tax } = useQuery({
    ...taxCountryQuery(country),
    enabled: country !== "" && shop !== null,
  });
  const isUnknown = shop !== null && tax?.isKnown === false;

  // What the law of the chosen country asks for stands there at once, and can be changed.
  const [filledFor, setFilledFor] = useState(issuer?.place.country ?? "");
  if (law && (tax || !shop) && filledFor !== country) {
    setFilledFor(country);
    form.change("taxNumberName", law.taxNumber.name);
    form.change("otherNumbers", Object.fromEntries(law.otherNumbers.map(({ name }) => [name, ""])));
    form.change("yearStarts", law.yearStarts);
    form.change("keepsFor", law.keepsFor);
    form.change("collects", isUnknown ? [] : [everywhereIn(country)]);
    if (!values.invoiceFormat) form.change("invoiceFormat", law.invoiceFormat);
    if (!values.creditFormat) form.change("creditFormat", law.creditFormat);
  }

  const { data: all } = useQuery(issuersQuery);
  /** Whether saving starts a new series. Buyers may have numbers like these from before a restore. */
  const begins = (format: "invoiceFormat" | "creditFormat") =>
    issuer?.[format] !== values[format] || issuer.yearStarts !== values.yearStarts;

  const example = usePreview(values, law !== undefined);
  const paper = example ? (
    <Paper html={example.html} title={text.preview} />
  ) : country ? (
    <Loading lines={8} />
  ) : (
    <p className="text-muted-foreground">{text.chooseCountry}</p>
  );

  return (
    <Page
      title={issuer && others > 0 ? issuer.legalName : others > 0 ? text.newOne : text.title}
      {...(back && { back })}
      facts={others === 0 || issuer?.isMain ? text.why : text.whyOther}
      actions={
        hasRoom
          ? []
          : [{ label: text.see, icon: <Eye aria-hidden />, onAction: () => setIsLooking(true) }]
      }
      more={
        issuer
          ? [
              [
                {
                  label: text.add,
                  icon: <Plus aria-hidden />,
                  link: <Link to="/settings/invoices/new" />,
                },
              ],
              [
                {
                  label: text.remove,
                  onAction: async () => {
                    await api.call("invoices.remove_issuer", { id: issuer.id });
                    toast.success(text.removed(issuer.legalName));
                    await navigate({ to: "/settings/invoices", ignoreBlocker: true });
                    await refresh();
                  },
                  asks: {
                    kind: "delete",
                    question: text.removeTitle(issuer.legalName),
                    consequence: others > 0 ? text.removeWhy : text.removeLast(shop !== null),
                    confirm: text.removeConfirm,
                  },
                },
              ],
            ]
          : []
      }
      saving={{
        done: text.saved,
        ...(example &&
          (begins("invoiceFormat") || begins("creditFormat")) && {
            asks: {
              kind: "publish",
              question: begins("invoiceFormat")
                ? text.firstTitle(example.invoice)
                : text.firstCredit(example.credit_note),
              consequence: text.firstWhy(waiting, all?.mayHaveForgotten === true),
              confirm: text.firstConfirm,
            },
          }),
        ...(issuer &&
          waiting > 0 && {
            needsPerson: { kind: "publish", consequence: text.issuesNow(waiting) },
          }),
        onSaved: () => {
          if (others > 0)
            navigate({ to: "/settings/invoices", ignoreBlocker: true }).catch(reportError);
        },
      }}
      preview={hasRoom ? paper : null}
    >
      {waiting > 0 && (
        <Notice tone="waiting" title={text.waiting(waiting)}>
          {text.waitingWhy}
        </Notice>
      )}
      <Form form={form}>
        <Fields title={text.who}>
          <AddressField
            label={text.address}
            hint={text.addressHint}
            {...form.field("place")}
            isRequired
          />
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
            <Numbers form={form} law={law} issuer={issuer} example={example} />
            <Keeping form={form} law={law} hasOthers={others > 0} />
            <Collecting form={form} home={country} isUnknown={isUnknown} />
          </>
        )}
      </Form>
      <Dialog isOpen={isLooking} onOpenChange={setIsLooking} title={text.preview} isWide>
        {paper}
      </Dialog>
    </Page>
  );
}

/** Asks for the example again once somebody stops typing. */
function usePreview(values: Values, enabled: boolean) {
  const settled = useSettled(JSON.stringify(inputOf(useDeferredValue(values))));
  const { data } = useQuery({
    ...ask("invoices.preview", JSON.parse(settled)),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    // It is one for every pause in typing.
    gcTime: 0,
  });
  return data;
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
  if (!shop) return null;
  return (
    <CollectsField
      field={form.field("collects")}
      currency={shop.currency}
      home={home}
      isUnknown={isUnknown}
    />
  );
}
