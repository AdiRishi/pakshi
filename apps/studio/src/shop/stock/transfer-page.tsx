import { StaffRefusal } from "@repo/staff-client";
import {
  CheckField,
  Facts,
  Form,
  Loaded,
  NumberField,
  Section,
  TextField,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales } from "../data.ts";
import { useItems, useLocations, type Transfer } from "./items.ts";
import { linesOf, type Arrived, type Receipt } from "./receipt.ts";
import { totalsOf, TransferMark, useRoute } from "./transfers-page.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/inventory/transfers/$id");

export function TransferPage() {
  const { id } = route.useParams();
  const query = useQuery({ ...ask("stock.transfers", { id }), ...followsSales });
  return (
    <Loaded from={query}>
      {([transfer]) => (transfer ? <TransferOf key={id} transfer={transfer} /> : <NotFound />)}
    </Loaded>
  );
}

function TransferOf({ transfer }: { transfer: Transfer }) {
  const text = useWords(words);
  const { number, moment, momentInside } = useFormat();
  const locations = useLocations();
  const form = useReceipt(transfer);
  const { units, remaining } = totalsOf(transfer);
  const { itemOf } = useItems(transfer.lines.map(({ item }) => item));
  const nameOf = (item: string) => itemOf(item)?.name ?? text.unnamed;
  return (
    <Page
      title={useRoute()(transfer)}
      back={{ label: text.transfers, link: <Link to="/inventory/transfers" /> }}
      state={<TransferMark transfer={transfer} />}
      facts={text.leftWith(units, momentInside(transfer.at))}
      saving={{
        submit: text.saveReceipt,
        done: text.saved,
        note: text.receiptWhy(locations.nameOf(transfer.to)),
        onSaved: form.reset,
      }}
      aside={
        <Section title={text.details}>
          <Facts
            items={[
              [text.from, locations.nameOf(transfer.from)],
              [text.to, locations.nameOf(transfer.to)],
              [text.left, moment(transfer.at)],
              [text.by, transfer.by],
              [text.note, transfer.note],
            ]}
          />
        </Section>
      }
    >
      {remaining > 0 && <Receive transfer={transfer} form={form} nameOf={nameOf} />}
      <Section title={remaining > 0 ? text.soFar : text.items}>
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1.5 pe-3 text-start font-medium">{text.item}</th>
                {[text.sent, text.stillComing, text.receivedOnes, text.damaged, text.missing].map(
                  (label) => (
                    <th key={label} className="px-2 text-end font-medium">
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {transfer.lines.map((line) => (
                <tr key={line.item} className="border-border border-t">
                  <th scope="row" className="min-w-36 py-2 pe-3 text-start font-medium">
                    <Link to="/inventory/$item" params={{ item: line.item }}>
                      {nameOf(line.item)}
                    </Link>
                  </th>
                  {(["units", "remaining", "received", "damaged", "missing"] as const).map((of) => (
                    <td key={of} className="px-2 text-end">
                      {number(line[of])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </Page>
  );
}

const nothing: Receipt = {};
const waitingIn = ({ lines }: Transfer) => lines.filter(({ remaining }) => remaining > 0);

/** What somebody unpacks now. Each receipt has a name of its own until the shop has answered. */
function useReceipt(transfer: Transfer) {
  const text = useWords(words);
  const { number } = useFormat();
  const client = useQueryClient();
  const [once, setOnce] = useState(() => crypto.randomUUID());
  /** How many were on the way before the first try, whose answer can get lost. */
  const [before, setBefore] = useState<number>();
  const answered = () => {
    setOnce(crypto.randomUUID());
    setBefore(undefined);
  };
  const waiting = waitingIn(transfer);
  const form = useForm<{ receipt: Receipt; isAll: boolean; note: string }>({
    saved: { receipt: nothing, isAll: false, note: "" },
    check: ({ receipt, isAll }) => ({
      receipt: linesOf(waiting, receipt, isAll).length ? undefined : text.nothingTyped,
      ...Object.fromEntries(
        waiting.flatMap(({ item, remaining }) => {
          const { received = 0, damaged = 0 } = receipt[item] ?? {};
          return (received ?? 0) + (damaged ?? 0) > remaining
            ? [[`receipt.${item}`, text.moreThanSent(number(remaining))]]
            : [];
        }),
      ),
    }),
    save: async ({ receipt, isAll, note }) => {
      const started = before ?? totalsOf(transfer).remaining;
      setBefore(started);
      try {
        await api.call("stock.receive_transfer", {
          id: transfer.id,
          once,
          lines: linesOf(waiting, receipt, isAll),
          note: note.trim() || null,
        });
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        const [now] = await client.query({
          ...ask("stock.transfers", { id: transfer.id }),
          staleTime: 0,
        });
        answered();
        await refreshShopAndMoney(client);
        // Another receipt arrived, from a colleague or from an earlier try whose answer got lost.
        if (now && totalsOf(now).remaining !== started) {
          form.change("receipt", nothing);
          return { problem: text.receivedMeanwhile };
        }
        return { problem: error.message };
      }
      answered();
      await refreshShopAndMoney(client);
      return undefined;
    },
  });
  return form;
}

interface ReceiveProps {
  transfer: Transfer;
  form: ReturnType<typeof useReceipt>;
  nameOf: (item: string) => string;
}

/** Whatever they don't mention is still on its way. */
function Receive({ transfer, form, nameOf }: ReceiveProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const waiting = waitingIn(transfer);
  const { receipt, isAll } = form.values;
  const write = (item: string, next: Partial<Arrived>) =>
    form.change("receipt", {
      ...receipt,
      [item]: { received: null, damaged: null, ...receipt[item], ...next },
    });
  const lines = linesOf(waiting, receipt, isAll);
  const sum = (of: "received" | "damaged" | "missing") =>
    lines.reduce((total, line) => total + line[of], 0);
  return (
    <Section
      title={text.receive}
      description={text.receiveWhy}
      action={{
        label: text.receiveAll,
        onAction: () =>
          form.change(
            "receipt",
            Object.fromEntries(
              waiting.map(({ item, remaining }) => [item, { received: remaining, damaged: null }]),
            ),
          ),
      }}
    >
      <Form form={form}>
        <ul aria-label={text.receive} className="divide-border divide-y">
          {waiting.map(({ item, remaining }) => (
            <li key={item} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
              <span className="min-w-0 flex-1 basis-48">
                <span className="block font-medium wrap-anywhere">{nameOf(item)}</span>
                <span className="text-muted-foreground block">
                  {text.onItsWay(number(remaining))}
                </span>
                {form.mistakeAt(`receipt.${item}`) !== undefined && (
                  <span role="alert" className="text-destructive block">
                    {form.mistakeAt(`receipt.${item}`)}
                  </span>
                )}
              </span>
              <div className="flex gap-4">
                {(["received", "damaged"] as const).map((of) => (
                  <NumberField
                    key={of}
                    label={of === "received" ? text.receivedOnes : text.damaged}
                    min={0}
                    max={remaining}
                    isDisabled={form.isSaving}
                    value={receipt[item]?.[of] ?? null}
                    onChange={(units) => write(item, { [of]: units })}
                  />
                ))}
              </div>
            </li>
          ))}
        </ul>
        {form.field("receipt").error !== undefined && (
          <p role="alert" className="text-destructive">
            {form.field("receipt").error}
          </p>
        )}
        <CheckField label={text.nothingElse} hint={text.nothingElseWhy} {...form.field("isAll")} />
        <TextField label={text.note} {...form.field("note")} />
        {lines.length > 0 && (
          <output className="bg-muted rounded-ui p-3">
            {text.willBe(number(sum("received")), number(sum("damaged")), number(sum("missing")))}
          </output>
        )}
      </Form>
    </Section>
  );
}
