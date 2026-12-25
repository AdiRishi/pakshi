import {
  ChecksField,
  FieldRow,
  Fields,
  Form,
  LongTextField,
  Mark,
  MediaField,
  MoneyField,
  NumberField,
  Page,
  PickSeveralField,
  Saving,
  Section,
  TextField,
  useForm,
  type Found,
  type Medium,
} from "@repo/ui";
import { ExternalLink } from "lucide-react";
import { useCallback, useState } from "react";

import { findMedia, swatch, upload, wait } from "../data/server.ts";
import { PageLink } from "../link.tsx";

interface Details {
  readonly title: string;
  readonly address: string;
  readonly text: string;
  readonly pictures: readonly Medium[];
  readonly tags: readonly Found[];
}

/** A product: what it is, and what it costs, are stored by two parts of the server. */
export function ProductPage() {
  const [details, setDetails] = useState<Details>({
    title: "Bagru kurta",
    address: "bagru-kurta",
    text: "Printed by hand in Bagru with indigo from the vat. Each one is a little different.",
    pictures: [0, 5, 10].map((at) => ({
      id: `picture-${at}`,
      name: `Kurta ${at + 1}.jpg`,
      url: swatch(at),
      kind: "image",
    })),
    tags: [{ value: "indigo", label: "Indigo" }],
  });
  const [selling, setSelling] = useState<{
    price: number | null;
    before: number | null;
    stock: number | null;
    markets: readonly ("IN" | "GB" | "MU")[];
  }>({ price: 1899_00, before: null, stock: 14, markets: ["IN"] });

  const about = useForm({
    saved: details,
    required: ["title", "address"],
    save: async (values) => {
      await wait(400);
      if (values.address === "saree") {
        return { mistakes: { address: "Another product has this address already." } };
      }
      setDetails(values);
      return undefined;
    },
  });
  const sale = useForm({
    saved: selling,
    required: ["price"],
    check: ({ price, before }) =>
      price !== null && before !== null && before <= price
        ? { before: "This has to be more than the price now." }
        : {},
    save: async (values) => {
      await wait(300);
      setSelling(values);
    },
  });
  const search = useCallback(async (text: string) => {
    await wait(200);
    const tags = ["Indigo", "Cotton", "Block print", "Summer", "New"];
    return {
      items: tags
        .filter((tag) => tag.toLowerCase().includes(text.toLowerCase()))
        .map((label) => ({ value: label.toLowerCase(), label })),
      hasMore: false,
    };
  }, []);

  return (
    <Page
      title={details.title}
      back={{ label: "Products", link: <PageLink to="/home" /> }}
      state={<Mark tone="good">In the shop</Mark>}
      actions={[
        { label: "See it", icon: <ExternalLink aria-hidden />, link: <PageLink to="/product" /> },
      ]}
      more={[
        [{ label: "Duplicate", onAction: () => wait(600) }],
        [
          {
            label: "Delete…",
            onAction: () => wait(600),
            asks: {
              kind: "delete",
              question: "Delete Bagru kurta?",
              consequence: "It goes from the shop. Orders with it stay as they are.",
              confirm: "Delete it",
            },
          },
        ],
      ]}
    >
      <Saving done="Product saved">
        <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <Form form={about}>
            <TextField label="Name" maxLength={120} {...about.field("title")} />
            <LongTextField label="Description" maxLength={2000} {...about.field("text")} />
            <MediaField
              label="Pictures"
              upload={upload}
              library={findMedia}
              accept="image/*"
              max={12}
              {...about.field("pictures")}
            />
            <PickSeveralField
              label="Tags"
              search={search}
              onCreate={async (label) => {
                await wait(300);
                return { value: label.toLowerCase(), label };
              }}
              {...about.field("tags")}
            />
            <TextField
              label="Address"
              hint="Type “saree” to see what happens when the server refuses."
              {...about.field("address")}
            />
          </Form>
          <Form form={sale}>
            <Fields title="Price and stock">
              <FieldRow>
                <MoneyField label="Price" currency="INR" {...sale.field("price")} />
                <MoneyField label="Price before" currency="INR" {...sale.field("before")} />
              </FieldRow>
              <NumberField label="In stock" hasSteps min={0} {...sale.field("stock")} />
              <ChecksField
                label="Sold in"
                choices={[
                  { value: "IN", label: "India" },
                  { value: "GB", label: "United Kingdom" },
                  { value: "MU", label: "Mauritius" },
                ]}
                {...sale.field("markets")}
              />
            </Fields>
          </Form>
        </div>
      </Saving>
      <div className="mt-8">
        <Section
          title="A colleague saves meanwhile"
          description="Change the name above, and then press this."
          action={{
            label: "Let them save",
            onAction: () =>
              setDetails({ ...details, title: "Bagru kurta, long", text: "Printed by hand." }),
          }}
        >
          {null}
        </Section>
      </div>
    </Page>
  );
}
