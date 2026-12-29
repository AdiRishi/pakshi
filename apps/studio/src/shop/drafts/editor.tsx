import { describeThing, nameOfThing } from "@repo/definition/values";
import { StaffCallFailed, StaffRefusal } from "@repo/staff-client";
import {
  AddressField,
  Button,
  CountryField,
  Fields,
  Form,
  Loaded,
  MoneyField,
  Notice,
  NumberField,
  PickField,
  RadioField,
  SelectField,
  TextField,
  toast,
  useForm,
  type Found,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useRef, useState } from "react";

import { api, ask, type Answer, type Question } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { nameOfPerson } from "../../people/data.ts";
import { atFields } from "../../saving/refused.ts";
import { marketsQuery, type Market } from "../../settings/delivery/data.ts";
import { waysQuery } from "../../settings/ways/data.ts";
import { useCan } from "../../shell/me.ts";
import { Page } from "../../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../../shell/site.ts";
import { usualMarket, useMarketName } from "../markets.ts";
import { useOrdersBack } from "../orders/back.tsx";
import { useOrderCall } from "../orders/use-order-call.ts";
import { words as orderWords } from "../orders/words.ts";
import { words } from "./words.ts";

type Draft = Answer<"orders.draft">;
type Save = Question<"orders.save_draft">;
type Line = { variant: string; label: string; quantity: number | null; note: string };
type Values = Pick<Save, "name" | "email" | "language" | "address" | "market" | "deposit"> & {
  phone: string;
  code: string;
  accountId: Found | null;
  items: readonly Line[];
  delivery: string | null;
  payBy: Save["payBy"] | "deposit";
};

export function NewDraft() {
  const markets = useQuery(marketsQuery);
  return <Loaded from={markets}>{(all) => <Editor markets={all} />}</Loaded>;
}

export function EditDraft() {
  const { id } = getRouteApi("/studio/orders/drafts/$id/edit").useParams();
  const draft = useQuery(ask("orders.draft", { id }));
  const markets = useQuery(marketsQuery);
  return (
    <Loaded from={draft}>
      {(saved) =>
        saved.state === "held" || saved.state === "expired" ? (
          <Loaded from={markets}>{(all) => <Editor key={id} markets={all} draft={saved} />}</Loaded>
        ) : (
          <Navigate to="/orders/drafts/$id" params={{ id }} replace />
        )
      }
    </Loaded>
  );
}

const emptyAddress = (country: string) => ({
  country,
  line1: "",
  line2: "",
  city: "",
  region: "",
  postcode: "",
});

function Editor({ markets, draft }: { markets: readonly Market[]; draft?: Draft }) {
  const text = useWords(words);
  const order = useWords(orderWords);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const marketName = useMarketName();
  const back = useOrdersBack();
  const navigate = useNavigate();
  const call = useOrderCall();
  const ways = useQuery(waysQuery);
  const [id] = useState(() => draft?.id ?? crypto.randomUUID());
  const uncertain = useRef(false);
  const findPrevious = async () => {
    try {
      await api.call("orders.draft", { id });
      return true;
    } catch (error) {
      if (!(error instanceof StaffRefusal && error.code === "not_found")) throw error;
      uncertain.current = false;
      return false;
    }
  };
  const main = markets.find(({ id }) => id === usualMarket);
  const form = useForm<Values>({
    saved: {
      name: draft?.name ?? "",
      email: draft?.email ?? "",
      phone: draft?.phone ?? "",
      accountId: draft?.accountId
        ? { value: draft.accountId, label: draft.name || draft.email }
        : null,
      language: draft?.language ?? languages[0],
      market: draft?.market ?? usualMarket,
      address: draft?.address ?? emptyAddress(main?.countries[0] ?? ""),
      delivery: draft?.delivery ?? null,
      code: draft?.code ?? "",
      payBy: draft?.deposit ? "deposit" : (draft?.payBy ?? "online"),
      deposit: draft?.deposit ?? null,
      items:
        draft?.quote.lines.map((line) => ({
          variant: line.variant,
          label: nameOfThing(line),
          quantity: line.quantity,
          note: line.note ?? "",
        })) ?? [],
    },
    required: ["items", "name", "email", "delivery"],
    check: ({ items, deposit, payBy }) => ({
      items: items.some(({ quantity }) => !quantity) ? text.quantities : undefined,
      deposit: payBy === "deposit" && !deposit ? text.positive : undefined,
    }),
    save: (values) =>
      atFields(async () => {
        const { items, accountId, address, delivery, code, payBy, deposit, phone, ...buyer } =
          values;
        if (!delivery) return;
        if (uncertain.current && (await findPrevious())) {
          toast.warning(text.recovered);
          return;
        }
        const input: Save = {
          ...buyer,
          id,
          revision: draft?.revision ?? 0,
          phone: phone || null,
          accountId: accountId?.value ?? null,
          delivery,
          address: collects ? emptyAddress(address.country) : address,
          code: code.trim() || null,
          payBy: payBy === "cash" ? "cash" : "online",
          deposit: payBy === "deposit" ? deposit : null,
          items: items.map(({ variant, quantity, note }) => ({
            variant,
            quantity: quantity ?? 0,
            ...(note && { note }),
          })),
        };
        try {
          await call("orders.save_draft", input);
        } catch (error) {
          if (draft || !(error instanceof StaffCallFailed)) throw error;
          uncertain.current = true;
          if (!(await findPrevious())) throw error;
        }
      }),
  });
  const { market, language, delivery, address, payBy } = form.values;
  const selected = markets.find(({ id }) => id === market);
  const choices = useQuery(
    ask("orders.draft_choices", { market, language, search: null, cursor: null }),
  );
  const method = choices.data?.deliveries.find((one) => one.id === delivery);
  const collects = method?.collects;
  const cash = ways.data?.cash;
  const takesCash =
    cash?.isOn &&
    !collects &&
    (!cash.deliveries || (delivery && cash.deliveries.includes(delivery)));
  return (
    <Page
      title={draft ? text.edit : text.draft}
      facts={text.help}
      back={
        draft ? { label: text.draft, link: <Link to="/orders/drafts/$id" params={{ id }} /> } : back
      }
      saving={{
        isNew: !draft || draft.state === "expired",
        submit: text.hold,
        done: text.saved,
        onSaved: () => {
          navigate({
            to: "/orders/drafts/$id",
            params: { id },
            replace: true,
            ignoreBlocker: true,
          }).catch(reportError);
        },
      }}
    >
      <Form form={form}>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] [&_button]:scroll-mb-36 [&_input]:scroll-mb-36">
          <div className="grid min-w-0 gap-6">
            <Fields title={order.items}>
              {markets.length > 1 && (
                <SelectField
                  label={text.market}
                  choices={markets.map((one) => ({
                    value: one.id,
                    label: marketName(one) + " · " + one.currency,
                  }))}
                  {...form.field("market")}
                  onChange={(next) => {
                    const chosen = markets.find((one) => one.id === next);
                    if (!chosen || chosen === selected) return;
                    form.change("market", chosen.id);
                    form.change("delivery", null);
                    form.change("deposit", null);
                    if (!chosen.countries.includes(address.country))
                      form.change("address", emptyAddress(chosen.countries[0] ?? ""));
                  }}
                />
              )}
              {draft && form.field("items").onTakeTheirs && (
                <Notice tone="waiting" title={text.theirs}>
                  <ul>
                    {draft.quote.lines.map((line, index) => (
                      <li key={index}>
                        {[describeThing(line), line.note].filter(Boolean).join(" · ")}
                      </li>
                    ))}
                  </ul>
                </Notice>
              )}
              <Items key={market + " " + language} form={form} />
              <TextField label={text.code} maxLength={50} {...form.field("code")} />
            </Fields>
            <Fields title={text.terms}>
              <Loaded from={ways}>
                {() => (
                  <RadioField
                    label={text.payment}
                    {...form.field("payBy")}
                    choices={[
                      { value: "online", label: text.full },
                      { value: "deposit", label: text.deposit, hint: text.why },
                      ...(takesCash || payBy === "cash"
                        ? [{ value: "cash", label: order.cash } as const]
                        : []),
                    ]}
                    onChange={(next) => form.change("payBy", next ?? "online")}
                  />
                )}
              </Loaded>
              {payBy === "deposit" && selected && (
                <MoneyField
                  label={text.amount}
                  currency={selected.currency}
                  {...form.field("deposit")}
                  isRequired
                />
              )}
            </Fields>
          </div>
          <div className="grid min-w-0 gap-6">
            <Fields title={order.buyer}>
              <Buyer form={form} />
              {languages.length > 1 && (
                <SelectField
                  label={text.language}
                  choices={languages.map((value) => ({ value, label: languageName(value) }))}
                  {...form.field("language")}
                  onChange={(next) => form.change("language", next ?? languages[0])}
                />
              )}
            </Fields>
            <Fields title={order.delivery}>
              <Loaded from={choices}>
                {({ deliveries }) =>
                  deliveries.length ? (
                    <SelectField
                      label={order.delivery}
                      choices={deliveries.map(({ id, name }) => ({ value: id, label: name }))}
                      {...form.field("delivery")}
                      onChange={(next) => {
                        form.change("delivery", next);
                        if (
                          payBy === "cash" &&
                          (deliveries.find((one) => one.id === next)?.collects ||
                            (cash?.deliveries && next && !cash.deliveries.includes(next)))
                        )
                          form.change("payBy", "online");
                      }}
                    />
                  ) : (
                    <Notice tone="waiting">{text.deliveryMissing}</Notice>
                  )
                }
              </Loaded>
              {collects ? (
                <CountryField
                  label={text.country}
                  countries={selected?.countries ?? []}
                  value={address.country}
                  onChange={(country) => form.change("address", emptyAddress(country))}
                />
              ) : (
                <AddressField
                  label={order.fields.address}
                  countries={selected?.countries ?? []}
                  {...form.field("address")}
                  isRequired
                  mistakeAt={(part) => form.mistakeAt(`address.${part}`)}
                />
              )}
            </Fields>
          </div>
        </div>
      </Form>
    </Page>
  );
}

function Buyer({ form }: { form: ReturnType<typeof useForm<Values>> }) {
  const text = useWords(words);
  const { fields } = useWords(orderWords);
  const can = useCan();
  const cursors = useRef(new Map<number, string | null>());
  const people = useRef(new Map<string, Answer<"accounts.list">["items"][number]>());
  return (
    <>
      {can("people.read") && (
        <PickField
          label={text.buyer}
          placeholder={text.guest}
          {...form.field("accountId")}
          search={async (search, { signal, page }) => {
            const result = await api.call(
              "accounts.list",
              {
                search: search.trim() || null,
                cursor: cursors.current.get(page) ?? null,
                where: { hasAccount: true },
              },
              { signal },
            );
            if (!signal.aborted) cursors.current.set(page + 1, result.nextCursor);
            const items = result.items
              .filter((one) => one.email && !one.blockedAt)
              .map((one) => {
                people.current.set(one.id, one);
                return { value: one.id, label: nameOfPerson(one), hint: one.email ?? "" };
              });
            return { items, hasMore: result.nextCursor !== null };
          }}
          onChange={(chosen) => {
            form.change("accountId", chosen);
            const person = chosen && people.current.get(chosen.value);
            if (!person) return;
            form.change("name", person.name ?? "");
            form.change("email", person.email ?? "");
            form.change("phone", person.phone ?? "");
            if (person.language) form.change("language", person.language);
          }}
        />
      )}
      {form.values.accountId && (
        <div>
          <Button
            label={text.unlink}
            onAction={() => {
              form.change("accountId", null);
              form.change("name", "");
              form.change("email", "");
              form.change("phone", "");
            }}
          />
        </div>
      )}
      <TextField label={fields.name} {...form.field("name")} maxLength={200} />
      <TextField
        type="email"
        label={fields.email}
        {...form.field("email")}
        maxLength={200}
        isReadOnly={!!form.values.accountId}
      />
      <TextField type="tel" label={fields.phone} {...form.field("phone")} maxLength={200} />
    </>
  );
}

function Items({ form }: { form: ReturnType<typeof useForm<Values>> }) {
  const text = useWords(words);
  const money = useMoney();
  const { items, market, language } = form.values;
  const cursors = useRef(new Map<number, string | null>());
  const change = (line: Line, next: Partial<Line>) =>
    form.change(
      "items",
      items.map((one) => (one === line ? { ...line, ...next } : one)),
    );
  return (
    <>
      <ul className="divide-border divide-y empty:hidden">
        {items.map((line, index) => (
          <li key={line.variant + ":" + index} className="grid gap-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1 basis-40 font-medium wrap-anywhere">
                {line.label}
              </span>
              <div className="flex items-center gap-2">
                <NumberField
                  hasSteps
                  isLabelHidden
                  label={text.quantity(line.label)}
                  min={1}
                  max={10000}
                  value={line.quantity}
                  onChange={(quantity) => change(line, { quantity })}
                />
                <Button
                  isIconOnly
                  variant="quiet"
                  icon={<X aria-hidden />}
                  label={text.remove}
                  about={line.label}
                  onAction={() =>
                    form.change(
                      "items",
                      items.filter((one) => one !== line),
                    )
                  }
                />
              </div>
            </div>
            <TextField
              isLabelHidden
              label={text.note(line.label)}
              placeholder={text.note(line.label)}
              maxLength={500}
              value={line.note}
              onChange={(note) => change(line, { note })}
            />
          </li>
        ))}
      </ul>
      <PickField
        label={text.add}
        placeholder={text.find}
        {...form.field("items")}
        value={null}
        onChange={(found) => {
          if (!found) return;
          const existing = items.find((line) => line.variant === found.value);
          if (existing) change(existing, { quantity: (existing.quantity ?? 0) + 1 });
          else
            form.change("items", [
              ...items,
              { variant: found.value, label: found.label, quantity: 1, note: "" },
            ]);
        }}
        search={async (query, { signal, page }) => {
          const result = await api.call(
            "orders.draft_choices",
            {
              market,
              language,
              search: query.trim() || null,
              cursor: cursors.current.get(page) ?? null,
            },
            { signal },
          );
          if (!signal.aborted) cursors.current.set(page + 1, result.nextCursor);
          return {
            items: result.items.map((one) => ({
              value: one.variant,
              label: nameOfThing(one),
              hint: one.price ? money(one.price) : text.unavailable,
            })),
            hasMore: result.nextCursor !== null,
          };
        }}
      />
    </>
  );
}
