import { type Place, placeIn } from "@repo/addresses";
import {
  AddressField,
  Fields,
  Form,
  Loaded,
  PhoneField,
  Section,
  TextField,
  useForm,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { couriersQuery, type Couriers } from "../../shop/couriers/data.ts";
import { saveSending } from "../../shop/couriers/pretended.ts";
import { CourierStanding } from "../connections-page.tsx";
import { BoxesField, type BoxRow, sides } from "./boxes-field.tsx";
import { words } from "./courier-words.ts";
import { words as ofDelivery } from "./words.ts";

/** What a shop says once, before its team books parcels: from where they leave, and in which boxes. */
export function CourierPage() {
  const text = useWords(words);
  const { title: delivery } = useWords(ofDelivery);
  const query = useQuery(couriersQuery);
  if (query.data?.couriers.length === 0) return <NotFound />;
  return (
    <Page
      title={text.title}
      back={{ label: delivery, link: <Link to="/settings/delivery" /> }}
      facts={<p className="max-w-prose text-pretty">{text.why}</p>}
      saving={{ done: text.done, note: text.note }}
    >
      <div className="grid max-w-xl gap-10">
        <Loaded from={query}>
          {(couriers) => (
            <>
              {couriers.couriers.map((courier) => (
                <Section key={courier.id} title={courier.title}>
                  <CourierStanding courier={courier} />
                </Section>
              ))}
              <Sending couriers={couriers} />
            </>
          )}
        </Loaded>
      </div>
    </Page>
  );
}

interface Values {
  name: string;
  place: Place;
  phone: string;
  email: string;
  boxes: readonly BoxRow[];
}

function Sending({ couriers: { sender, boxes } }: { couriers: Couriers }) {
  const text = useWords(words);
  const { texts } = useUi();
  const client = useQueryClient();
  const { name, shop } = useSite();
  const [country = ""] = shop?.deliverTo ?? [];
  const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "", country };
  const form = useForm<Values>({
    saved: {
      name: sender?.name ?? name,
      place: sender ? placeIn(sender) : nowhere,
      phone: sender?.phone ?? "",
      email: sender?.email ?? "",
      boxes,
    },
    required: ["name", "phone", "email"],
    check: ({ boxes: rows }) =>
      Object.fromEntries(
        rows.flatMap((box, index) =>
          (["name", ...sides] as const)
            .filter((part) => !box[part])
            .map((part) => [`boxes.${index}.${part}`, texts.form.missing]),
        ),
      ),
    save: ({ place, boxes: rows, ...who }) =>
      atFields(async () => {
        await saveSending({
          sender: { ...who, ...place },
          boxes: rows.map(({ length, width, height, grams, ...box }) => ({
            ...box,
            length: length ?? 0,
            width: width ?? 0,
            height: height ?? 0,
            grams: grams ?? 0,
          })),
        });
        await client.invalidateQueries({ queryKey: couriersQuery.queryKey });
      }),
  });
  return (
    <Form form={form}>
      <Fields title={text.from} description={text.fromWhy}>
        <TextField label={text.name} {...form.field("name")} />
        <AddressField label={text.address} {...form.field("place")} isRequired />
        <PhoneField
          label={text.phone}
          hint={text.contactHint}
          country={form.values.place.country}
          {...form.field("phone")}
        />
        <TextField type="email" label={text.email} {...form.field("email")} />
      </Fields>
      <div className="mt-5">
        <Fields title={text.boxes} description={text.boxesWhy}>
          <BoxesField
            field={form.field("boxes")}
            mistakeAt={(path) => form.mistakeAt(`boxes.${path}`)}
          />
        </Fields>
      </div>
    </Form>
  );
}
