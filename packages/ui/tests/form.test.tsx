import {
  Button,
  DateField,
  Form,
  MoneyField,
  Saving,
  TextField,
  useForm,
  type Refused,
} from "@repo/ui";
import { screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";

import { press, settle, show, type } from "./show.tsx";

interface Product {
  readonly title: string;
  readonly text: string;
}

const valueOf = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

interface EditorProps {
  save?: (product: Product) => Promise<Refused<Product> | void>;
}

/** The page of a product that a colleague also changes. */
function Editor({ save }: EditorProps) {
  const [saved, setSaved] = useState<Product>({ title: "Kurta", text: "Blue" });
  const form = useForm({
    saved,
    required: ["title"],
    save: async (values) => {
      const why = await save?.(values);
      if (!why) setSaved(values);
      return why;
    },
  });
  return (
    <>
      <Button label="Colleague" onAction={() => setSaved({ title: "Long kurta", text: "Red" })} />
      <Saving done="Product saved">
        <Form form={form}>
          <TextField label="Title" {...form.field("title")} />
          <TextField label="Text" {...form.field("text")} />
        </Form>
      </Saving>
    </>
  );
}

test("what a colleague saves shows, except where somebody typed", async () => {
  show(<Editor />);
  await type("Title", "My kurta");
  await press("Colleague");
  expect([valueOf("Title"), valueOf("Text")]).toEqual(["My kurta", "Red"]);

  await press("Take theirs");
  expect(valueOf("Title")).toBe("Long kurta");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("what the server refuses stands at its field until somebody changes that", async () => {
  const answers: (Refused<Product> | undefined)[] = [
    { mistakes: { title: "Another product has this title." }, problem: "Nothing was saved." },
  ];
  show(<Editor save={() => Promise.resolve(answers.shift())} />);
  await type("Title", "Saree");
  await press("Save");
  expect(screen.getByLabelText("Title").getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  expect(screen.getByText("Another product has this title.")).toBeTruthy();
  expect(screen.getByText("Nothing was saved.")).toBeTruthy();

  await type("Title", "Long saree");
  expect(screen.queryByText("Another product has this title.")).toBeNull();
  await press("Save");
  expect(screen.getByText("Product saved")).toBeTruthy();
});

function TwoForms({ onSend }: { onSend: (what: string) => void }) {
  const about = useForm({
    saved: { title: "Kurta" },
    save: async () => onSend("title"),
  });
  const sale = useForm<{ price: number | null; from: string | null }>({
    saved: { price: 1899_00, from: "2026-12-28" },
    required: ["price"],
    save: async ({ price, from }) => onSend(`${price} from ${from}`),
  });
  return (
    <Saving done="Saved">
      <Form form={about}>
        <TextField label="Title" {...about.field("title")} />
      </Form>
      <Form form={sale}>
        <MoneyField label="Price" currency="INR" {...sale.field("price")} />
        <DateField label="From" {...sale.field("from")} />
      </Form>
    </Saving>
  );
}

test("nothing of a page is sent while one of its forms has a mistake", async () => {
  const sent: string[] = [];
  show(<TwoForms onSend={(what) => void sent.push(what)} />);
  await type("Title", "Long kurta");
  await type("Price", "");
  await press("Save");
  expect(sent).toEqual([]);

  await type("Price", "2,499.50");
  await press("Save");
  expect(sent).toEqual(["title", "249950 from 2026-12-28"]);
});

test("a day that doesn't exist isn't left out in silence", async () => {
  const sent: string[] = [];
  show(<TwoForms onSend={(what) => void sent.push(what)} />);
  await type("Price", "2000");
  await type("From", "31/02/2027");
  await press("Save");
  await settle(250);
  expect(sent).toEqual([]);
  expect(screen.getByText("This isn't a day that you can choose.")).toBeTruthy();
});

test.each([
  { currency: "JPY", typed: "1200", stored: 1200 },
  { currency: "KWD", typed: "12.345", stored: 12_345 },
  { currency: "GBP", typed: "19.99", stored: 1999 },
])("an amount in $currency is stored in its smallest unit", async ({ currency, typed, stored }) => {
  const amounts: (number | null)[] = [];
  const Price = () => {
    const [value, setValue] = useState<number | null>(null);
    amounts.push(value);
    return <MoneyField label="Price" currency={currency} value={value} onChange={setValue} />;
  };
  show(<Price />);
  await type("Price", typed);
  expect(amounts.at(-1)).toBe(stored);
});
