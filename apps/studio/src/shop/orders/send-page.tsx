import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Loaded,
  Mark,
  Notice,
  ProgressBar,
  StepForm,
  TextField,
  TextLink,
  Section,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { backToList } from "../../lists/way.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { useThings } from "../things.ts";
import { batchWords } from "./batch-words.ts";
import { Done } from "./just-done.tsx";
import { packingWords } from "./packing-words.ts";
import { prepareBatch, toParcel, type Parcel, type Prepared } from "./parcels.ts";
import { inTurns } from "./turns.ts";
import { useColumn } from "./use-column.ts";
import { useScanOnButton } from "./use-scan-on-button.ts";
import { focusPackingPage } from "./use-send.ts";
import { words } from "./words.ts";

/** Sends the orders that somebody chose in the list, or else those that have waited longest. */
export function SendPage() {
  const chosen = useLocation({ select: ({ state }) => state.parcels });
  const waiting = useQuery({
    ...ask("orders.list", { show: "to_send", search: null, cursor: null, limit: 100 }),
    enabled: chosen === undefined,
  });
  const names = usePageNames();
  const text = useWords(words);
  const back = {
    label: names.orders,
    link: <Link to="/orders" {...backToList("orders.list")} />,
  };
  if (chosen) return <Parcels chosen={chosen} back={back} />;
  if (waiting.data) return <Parcels chosen={waiting.data.items.map(toParcel)} back={back} />;
  return (
    <Page title={text.sendMany("")} back={back}>
      <Loaded from={waiting}>{() => null}</Loaded>
    </Page>
  );
}

interface ParcelsProps {
  chosen: readonly Parcel[];
  back: { readonly label: string; readonly link: ReactElement };
}

function Parcels({ chosen, back }: ParcelsProps) {
  const text = useWords(words);
  const [selection] = useState(chosen);
  const query = useQuery({
    queryKey: ["packing", selection],
    queryFn: () => prepareBatch(selection),
    staleTime: Infinity,
    gcTime: 0,
  });
  const { number } = useFormat();
  if (!query.data)
    return (
      <Page title={text.sendManyTitle(selection.length, number(selection.length))} back={back}>
        <Loaded from={query}>{() => null}</Loaded>
      </Page>
    );
  return <Batch {...query.data} back={back} />;
}

type BatchProps = Awaited<ReturnType<typeof prepareBatch>> & Pick<ParcelsProps, "back">;
type Numbers = Readonly<Record<string, string>>;

function Batch({ parcels: initial, blocked, back }: BatchProps) {
  const text = useWords(words);
  const batch = useWords(batchWords);
  const { explain } = useUi();
  const { number } = useFormat();
  const [parcels, setParcels] = useState<readonly Prepared[]>(initial);
  const [review, setReview] = useState<readonly Prepared[]>();
  if (review)
    return (
      <Review
        rows={review}
        back={back}
        edit={() => {
          setParcels(review);
          setReview(undefined);
        }}
      />
    );
  return (
    <Page
      title={text.sendManyTitle(parcels.length, number(parcels.length))}
      back={back}
      facts={parcels.some((one) => !one.booked) ? text.sendManyWhy : batch.frozen}
    >
      {blocked.length > 0 && (
        <Notice tone="waiting" title={batch.blocked}>
          {blocked.map(({ name, error }) => (
            <p key={name}>
              <OrderLink name={name} /> · {error ? explain(error) : batch.changed}
            </p>
          ))}
        </Notice>
      )}
      {parcels.length ? (
        <TrackingFields
          rows={parcels}
          review={setReview}
          remove={(id) => setParcels((now) => now.filter((one) => one.id !== id))}
        />
      ) : (
        <Button label={batch.back} link={back.link} />
      )}
    </Page>
  );
}

function TrackingFields({
  rows: parcels,
  review,
  remove,
}: {
  rows: readonly Prepared[];
  review: (rows: readonly Prepared[]) => void;
  remove: (id: string) => void;
}) {
  const text = useWords(words);
  const batch = useWords(batchWords);
  const pack = useWords(packingWords);
  const { number } = useFormat();
  const manual = parcels.filter((one) => !one.booked);
  const [unfit, setUnfit] = useState<{ readonly id: string; readonly why: string }>();
  const [isOneTooMany, setIsOneTooMany] = useState(false);
  const count = number(parcels.length);
  const form = useForm<{ numbers: Numbers }>({
    saved: {
      numbers: Object.fromEntries(manual.map(({ id, request }) => [id, request.tracking ?? ""])),
    },
    check: ({ numbers }) =>
      Object.fromEntries(
        twice(
          parcels.map(({ id, booked, request }) => [
            id,
            booked ? (request.tracking ?? "") : (numbers[id]?.trim() ?? ""),
          ]),
        ).map((id) => [`numbers.${id}`, text.twice]),
      ),
    save: async ({ numbers }) => {
      if (unfit || isOneTooMany) return {};
      review(
        parcels.map((row) =>
          row.booked
            ? row
            : { ...row, request: { ...row.request, tracking: numbers[row.id]?.trim() || null } },
        ),
      );
      return undefined;
    },
  });

  function write(numbers: Readonly<Record<string, string>>) {
    setUnfit(undefined);
    setIsOneTooMany(false);
    form.change("numbers", { ...form.values.numbers, ...numbers });
  }

  const column = useColumn((from, lines) => {
    const below = manual.slice(from);
    const [first] = below;
    const pasted = lines.map((line) => line.trim());
    const why =
      pasted.length > below.length
        ? text.tooMany(pasted.length, below.length)
        : pasted.some((line) => line && !isNumber(line))
          ? text.onlyNumbers
          : undefined;
    if (why && first) return setUnfit({ id: first.id, why });
    write(
      Object.fromEntries(
        below.slice(0, pasted.length).map(({ id }, index) => [id, pasted[index] ?? ""]),
      ),
    );
  });
  // The packer has to look which label belongs to nothing here, so nothing is sent before they do.
  const around = useScanOnButton(() => {
    if (!manual.length) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setIsOneTooMany(true);
  });

  return (
    <div ref={around} className="grid max-w-3xl min-w-0 gap-4">
      <StepForm
        form={form}
        submit={batch.review(count)}
        needsPerson={{ kind: "send", consequence: batch.frozen }}
        takesFocus
      >
        <div ref={column} className="ui-panel divide-border divide-y">
          {parcels.map((row) => {
            const { id, name, booked, request } = row;
            const error = unfit?.id === id ? unfit.why : form.mistakeAt(`numbers.${id}`);
            return (
              <div key={id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                <ParcelName row={row} />
                <div className="flex min-w-0 flex-1 basis-64 items-start gap-1">
                  <div className="min-w-0 flex-1 wrap-anywhere">
                    {booked ? (
                      <>
                        <Mark tone="good">{pack.label}</Mark>
                        <p>{request.tracking ?? text.noTracking}</p>
                        {error && (
                          <p role="alert" className="text-destructive">
                            {error}
                          </p>
                        )}
                      </>
                    ) : (
                      <TextField
                        label={text.trackingOf(name)}
                        placeholder={text.tracking}
                        isLabelHidden
                        isScanned
                        value={form.values.numbers[id] ?? ""}
                        onChange={(typed) => write({ [id]: typed })}
                        error={error}
                      />
                    )}
                  </div>
                  <Button
                    label={text.notNow}
                    about={text.order(name)}
                    variant="quiet"
                    isIconOnly
                    icon={<X aria-hidden />}
                    onAction={() => {
                      if (unfit?.id === id) setUnfit(undefined);
                      remove(id);
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        {isOneTooMany && (
          <p ref={takeFocus} role="alert" tabIndex={-1} className="text-destructive outline-none">
            {text.oneTooMany}
          </p>
        )}
      </StepForm>
    </div>
  );
}

function ParcelName({ row }: { row: Prepared }) {
  const text = useWords(words);
  const pack = useWords(packingWords);
  const describe = useThings();
  return (
    <div className="min-w-0 flex-1 basis-52 wrap-anywhere">
      <p className="font-semibold">
        <OrderLink name={row.name} /> {row.buyer}
      </p>
      <p>{describe(row.inside)}</p>
      <p className="text-muted-foreground">
        {[row.town, row.service, row.cash && text.cash].filter(Boolean).join(" · ")}
      </p>
      {row.left.length > 0 && (
        <p>
          {pack.left} · {describe(row.left)}
        </p>
      )}
    </div>
  );
}

interface Results {
  at: number;
  sent: ReadonlyMap<Prepared, string>;
  failed: ReadonlyMap<Prepared, Error>;
}

function Review({
  rows,
  back,
  edit,
}: {
  rows: readonly Prepared[];
  back: ParcelsProps["back"];
  edit: () => void;
}) {
  const client = useQueryClient();
  const batch = useWords(batchWords);
  const text = useWords(words);
  const { explain } = useUi();
  const { number } = useFormat();
  const [result, setResult] = useState<Results>();
  const [done, setDone] = useState(0);
  const pending = result
    ? rows.filter((row) => {
        const failure = result.failed.get(row);
        return failure && !(failure instanceof StaffRefusal);
      })
    : rows;
  useEffect(focusPackingPage, [result]);
  const form = useForm({
    saved: {},
    save: async () => {
      const sent = new Map(result?.sent);
      const at = result?.at ?? Date.now();
      setDone(0);
      const failed = await inTurns(pending, async (row) => {
        try {
          const answer = await api.call("orders.send", row.request);
          sent.set(row, answer.parcel);
        } finally {
          setDone((value) => value + 1);
        }
      });
      for (const [row, error] of result?.failed ?? []) {
        if (error instanceof StaffRefusal) failed.set(row, error);
      }
      await refreshShopAndMoney(client);
      setResult({ sent, failed, at });
    },
  });
  const title = result ? batch.results : batch.check;
  const [first] = pending;
  const submit = !result
    ? batch.confirm
    : first && pending.length === 1
      ? batch.retry(first.name)
      : batch.retryMany(number(pending.length));
  return (
    <Page title={title} back={back} facts={result ? undefined : batch.frozen}>
      <div className="grid max-w-3xl min-w-0 gap-4">
        <Section title={text.parcels}>
          <ul className="divide-border divide-y">
            {rows.map((row) => {
              const error = result?.failed.get(row);
              return (
                <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                  <ParcelName row={row} />
                  <div className="grid min-w-0 basis-60 justify-items-start gap-1 wrap-anywhere">
                    <p>{row.request.tracking ?? text.noTracking}</p>
                    {error ? (
                      <>
                        <Mark tone="bad">{batch.failed}</Mark>
                        <p>{explain(error)}</p>
                        {error instanceof StaffRefusal && (
                          <TextLink
                            link={<Link to="/orders/$order" params={{ order: row.name }} />}
                          >
                            {text.order(row.name)}
                          </TextLink>
                        )}
                      </>
                    ) : (
                      result && <Mark tone="good">{text.status.sent}</Mark>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
        {result && !pending.length ? (
          <>
            {!result.failed.size && (
              <Done
                batch
                done={{
                  step: "sent",
                  at: result.at,
                  orders: rows.flatMap((row) => {
                    const parcel = result.sent.get(row);
                    return parcel ? [{ id: row.id, name: row.name, parcel }] : [];
                  }),
                }}
              />
            )}
            <Button label={batch.back} link={back.link} />
          </>
        ) : (
          <StepForm
            form={form}
            submit={submit}
            needsPerson={{
              kind: "send",
              consequence: text.sendManyEmails(pending.length, number(pending.length)),
            }}
          >
            {!result && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>{text.sendManyEmails(rows.length, number(rows.length))}</p>
                <Button
                  label={batch.edit}
                  variant="quiet"
                  onAction={edit}
                  isDisabled={form.isSaving}
                />
              </div>
            )}
            {!result && rows.some(({ request }) => !request.tracking) && (
              <Notice tone="waiting">{text.sendWithoutWhy}</Notice>
            )}
            {form.isSaving && <ProgressBar label={title} done={done} of={pending.length} />}
          </StepForm>
        )}
      </div>
    </Page>
  );
}

const takeFocus = (element: HTMLElement | null) => element?.focus();

/** It opens beside this page, which has numbers that nobody has saved. */
const OrderLink = ({ name }: { name: string }) => (
  <TextLink link={<Link to="/orders/$order" params={{ order: name }} target="_blank" />}>
    {name}
  </TextLink>
);

/** Tells what somebody copied out of a table from its heading, and from two columns of it. */
const isNumber = (line: string) => /\d/u.test(line) && !line.includes("\t");

/** The IDs of those whose number another one has too, however somebody typed it. */
function twice(all: readonly (readonly [id: string, number: string])[]) {
  const same = (number: string) => number.replaceAll(/\s/gu, "").toUpperCase();
  const byNumber = Map.groupBy(all, ([, number]) => same(number));
  return all
    .filter(([, number]) => number !== "" && (byNumber.get(same(number))?.length ?? 0) > 1)
    .map(([id]) => id);
}
