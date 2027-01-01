import { placeIn } from "@repo/addresses";
import {
  AddressField,
  CheckField,
  Facts,
  Form,
  LinkList,
  Loaded,
  LongTextField,
  Mark,
  Section,
  TextField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState } from "react";

import { ask, type Question } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useRecorded } from "../../mutations/use-recorded.ts";
import { useCan } from "../../shell/me.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { useMarketName } from "../../shop/markets.ts";
import { useLocations, type Location } from "../../shop/stock/items.ts";
import { byMarketQuery } from "../delivery/data.ts";
import { words } from "./words.ts";

export function NewLocation() {
  return <LocationForm />;
}

export function LocationPage() {
  const { id } = getRouteApi("/studio/settings/locations/$id").useParams();
  const { query } = useLocations();
  return (
    <Loaded from={query}>
      {(all) => {
        const location = all.find((one) => one.id === id);
        return location ? <LocationForm key={id} location={location} /> : <NotFound />;
      }}
    </Loaded>
  );
}

type Address = NonNullable<Location["address"]>;
type Saving = Question<"stock.save_location">;

const nowhere = {
  name: "",
  line1: "",
  line2: "",
  city: "",
  region: "",
  postcode: "",
  country: "",
  phone: "",
};

interface Values {
  readonly name: string;
  readonly hasAddress: boolean;
  readonly address: Address;
  readonly pickup: boolean;
  readonly instructions: string;
}

/** What they saved. `values` are those of the form, if they didn't only open or close it. */
interface Sent {
  readonly values: Values | null;
  readonly revision: number;
}

/** A place that keeps goods or hands them over. Without `given` it is a new one. */
function LocationForm({ location: given }: { location?: Location }) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const { shop } = useSite();
  const [id] = useState(() => given?.id ?? crypto.randomUUID());
  // A new one can be there already, from a try whose answer got lost.
  const { all } = useLocations();
  const location = given ?? all.find((one) => one.id === id);
  const country = shop?.deliverTo.length === 1 ? (shop.deliverTo[0] ?? "") : "";

  const { decision, settled } = useRecorded<Sent>(refreshShopAndMoney);

  const store = (wanted: Omit<Saving, "once">, values: Values | null) =>
    decision.send("stock.save_location", (once) => ({ ...wanted, once }), {
      values,
      revision: wanted.revision,
    });

  const form = useForm<Values>({
    saved: {
      name: location?.name ?? "",
      hasAddress: location ? location.address !== null : true,
      address: location?.address ?? { ...nowhere, country },
      pickup: location?.pickup ?? false,
      instructions: location?.instructions ?? "",
    },
    required: ["name"],
    save: async (values) => {
      const { name, hasAddress, address, pickup, instructions } = values;
      const wanted = {
        id,
        name: name.trim(),
        // The address field edits the place, never the contact name or phone.
        address: hasAddress ? { ...(location?.address ?? nowhere), ...placeIn(address) } : null,
        pickup: hasAddress && pickup,
        instructions: instructions.trim() || null,
        active: location?.active ?? true,
        revision: location?.revision ?? 0,
      };
      const outcome = await store(wanted, values);
      if (outcome.status !== "unanswered") await refreshShopAndMoney(client);
      if (outcome.status !== "saved_earlier") return settled(outcome);
      if (outcome.typed?.values) form.accept(outcome.typed.values);
      return { problem: outcome.refusal.message };
    },
  });
  const revision = location?.revision;
  // A save without an answer may be what the page shows now. The shop writes an address in its own way,
  // so only its record can tell that from the save of a colleague. Sending it again is safe only once the
  // location is past the revision that it was for, because then it can't be saved any more.
  const settleOwnSave = useEffectEvent(async () => {
    await decision.whenIdle();
    const sent = decision.unanswered;
    if (revision === undefined || !sent.length || sent.some((one) => one.revision >= revision))
      return;
    const outcome = await decision.settle();
    if (outcome?.status === "refused" && outcome.refusal.code === "condition") decision.giveUp();
    if (outcome?.status !== "saved" && outcome?.status !== "saved_earlier") return;
    await refreshShopAndMoney(client);
    if (outcome.typed?.values) form.accept(outcome.typed.values);
  });
  useEffect(() => {
    settleOwnSave().catch(reportError);
  }, [revision]);

  const { hasAddress, pickup } = form.values;
  const goBack = () => navigate({ to: "/settings/locations", ignoreBlocker: true });

  const change = (active: boolean) => async () => {
    if (!location) return;
    const outcome = await store({ ...location, active }, null);
    await refreshShopAndMoney(client);
    if (outcome.status === "saved_earlier") throw outcome.refusal;
    const why = settled(outcome);
    if (why) {
      toast.warning(why.problem);
      return;
    }
    toast.success(active ? text.isOpen(location.name) : text.isClosed(location.name));
  };

  return (
    <Page
      title={location?.name ?? text.add}
      back={{ label: text.title, link: <Link to="/settings/locations" /> }}
      {...(location && {
        state: location.active ? <Mark tone="good">{text.open}</Mark> : <Mark>{text.closed}</Mark>,
        aside: <Now location={location} />,
        // The first place of a shop is where its orders and returns go.
        ...(location.id !== "main" && {
          more: [
            [
              location.active
                ? {
                    label: text.close,
                    asks: {
                      kind: "stop",
                      question: text.closeTitle(location.name),
                      consequence: text.closeWhy,
                      confirm: text.close,
                    },
                    onAction: change(false),
                  }
                : { label: text.openAgain, onAction: change(true) },
            ],
          ],
        }),
      })}
      saving={{
        done: text.saved,
        isNew: !location,
        onSaved: () => {
          if (!given) goBack().catch(reportError);
        },
      }}
    >
      <div className="max-w-2xl">
        <Form form={form}>
          <TextField label={text.name} hint={text.nameWhy} {...form.field("name")} />
          <CheckField
            label={text.hasAddress}
            hint={text.hasAddressWhy}
            {...form.field("hasAddress")}
          />
          {hasAddress && (
            <AddressField label={text.address} {...form.field("address")} isRequired />
          )}
          {hasAddress && (
            <CheckField label={text.pickup} hint={text.pickupWhy} {...form.field("pickup")} />
          )}
          {hasAddress && pickup && (
            <LongTextField
              label={text.instructions}
              hint={text.instructionsWhy}
              rows={3}
              {...form.field("instructions")}
            />
          )}
        </Form>
      </div>
    </Page>
  );
}

/** What depends on it, before somebody changes or closes it. */
function Now({ location }: { location: Location }) {
  const text = useWords(words);
  return (
    <>
      {useCan()("stock.edit") && <StockThere location={location.id} />}
      <Section title={text.use}>
        <Facts items={[[text.order, location.id === "main" ? text.first : text.afterMain]]} />
        {location.active && location.pickup && <Pickup location={location.id} />}
      </Section>
    </>
  );
}

const shows = ["all", "uncounted", "expected"] as const;

function StockThere({ location }: { location: string }) {
  const text = useWords(words);
  const { number } = useFormat();
  const { isSeveral } = useLocations();
  const totals = useQueries({
    queries: shows.map((show) =>
      ask("stock.items", { show, location, search: null, cursor: null, limit: 1, total: true }),
    ),
  });
  const filters = isSeveral ? { location: { choices: [location] } } : {};
  return (
    <Section title={text.now}>
      <LinkList
        label={text.now}
        rows={shows.map((show, index) => {
          const total = totals[index]?.data?.total;
          return {
            id: show,
            label: text.shows[show],
            end: typeof total === "number" && number(total),
            link: <Link to="/inventory" search={{ list: show, filters }} />,
          };
        })}
      />
    </Section>
  );
}

function Pickup({ location }: { location: string }) {
  const text = useWords(words);
  const [language] = useSite().languages;
  const marketName = useMarketName();
  const canAdd = useCan()("payments.read");
  const { data: markets } = useQuery(byMarketQuery);
  if (!markets) return null;
  const methods = markets.flatMap((market) =>
    market.deliveries
      .filter((one) => one.collects && one.location === location)
      .map(({ id, name }) => ({
        id,
        label: name[language] ?? text.offeredAs,
        ...(markets.length > 1 && { detail: marketName(market) }),
        link: <Link to="/settings/delivery/$id" params={{ id }} />,
      })),
  );
  if (methods.length) return <LinkList label={text.offeredAs} rows={methods} />;
  return (
    <>
      <Mark tone="waiting">{text.notOffered}</Mark>
      {canAdd && (
        <LinkList
          label={text.offeredAs}
          rows={[
            {
              id: "delivery",
              label: text.offerPickup,
              link: <Link to="/settings/delivery/new" search={{ location }} />,
            },
          ]}
        />
      )}
    </>
  );
}
