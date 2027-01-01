import type { Place } from "@repo/addresses";
import {
  AddressField,
  Button,
  CountriesField,
  DateField,
  Form,
  FormDialog,
  MomentField,
  MoneyField,
  NumberField,
  Page,
  PhoneField,
  PickField,
  RadioField,
  TextField,
  UiClock,
  useForm,
  type Refused,
  type SavingOptions,
} from "@repo/ui";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";

import { controlTimeouts, loadPlaceForm, press, settle, show, type } from "./show.tsx";

interface Product {
  readonly title: string;
  readonly text: string;
}

const valueOf = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

interface EditorProps {
  save?: (product: Product) => Promise<Refused<Product> | void>;
  saving?: SavingOptions;
}

/** The page of a product that a colleague also changes. */
function Editor({ save, saving = { done: "Product saved" } }: EditorProps) {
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
    <Page title="Product" saving={saving}>
      <Button label="Colleague" onAction={() => setSaved({ title: "Long kurta", text: "Red" })} />
      <Form form={form}>
        <TextField label="Title" {...form.field("title")} />
        <TextField label="Text" {...form.field("text")} />
      </Form>
    </Page>
  );
}

test("untouched fields follow a colleague while a local title can be kept or replaced", async () => {
  show(<Editor />);
  await type("Title", "My kurta");
  await press("Colleague");
  expect([valueOf("Title"), valueOf("Text")]).toEqual(["My kurta", "Red"]);

  await press("Use saved value");
  expect(valueOf("Title")).toBe("Long kurta");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

async function addPreview(narrow: null | undefined) {
  const saved: string[] = [];
  function ProductPage({ wide }: { wide: boolean }) {
    const form = useForm({
      saved: { title: "Kurta" },
      save: async ({ title }) => {
        saved.push(title);
      },
    });
    return (
      <Page title="Product" preview={wide ? <p>The page</p> : narrow}>
        <Form form={form}>
          <TextField label="Title" {...form.field("title")} />
        </Form>
      </Page>
    );
  }

  const { rerender } = show(<ProductPage wide={false} />);
  await type("Title", "My kurta");
  act(() => screen.getByLabelText("Title").focus());
  rerender(<ProductPage wide />);
  expect(valueOf("Title")).toBe("My kurta");
  return saved;
}

test("revealing a reserved preview keeps focus in the title and saves the draft", async () => {
  const saved = await addPreview(null);
  expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  await press("Save");
  expect(saved).toEqual(["My kurta"]);
});

test("adding a preview that moves the fields keeps the draft available to save", async () => {
  const saved = await addPreview(undefined);
  await press("Save");
  expect(saved).toEqual(["My kurta"]);
});

test("undo releases the title for a later edit by a colleague", async () => {
  show(<Editor />);
  await type("Title", "Kurta x");
  await type("Title", "Kurta");
  await press("Colleague");
  expect(valueOf("Title")).toBe("Long kurta");
});

test("an acknowledged edit leaves no unsaved changes", async () => {
  show(<Editor />);
  await type("Text", "Green");
  await press("Save");
  expect(valueOf("Text")).toBe("Green");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test.each(["Blue", "Red"])(
  "a late save keeps the newer text %s available to save",
  async (text) => {
    const reply = Promise.withResolvers<void>();
    const saved: string[] = [];
    show(
      <Editor
        save={async (product) => {
          saved.push(product.text);
          await reply.promise;
        }}
      />,
    );

    await type("Text", "Green");
    await press("Save");
    expect(saved).toEqual(["Green"]);
    await type("Text", text);
    expect(valueOf("Text")).toBe(text);

    await act(async () => reply.resolve());
    expect(valueOf("Text")).toBe(text);
    await press("Save");
    expect(saved).toEqual(["Green", text]);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await press("Colleague");
    expect(valueOf("Text")).toBe("Red");
  },
);

test("undoing a refused edit leaves the field clean for a colleague's next change", async () => {
  const reply = Promise.withResolvers<Refused<Product>>();
  show(<Editor save={() => reply.promise} />);
  await type("Text", "Green");
  await press("Save");
  await type("Text", "Blue");
  await act(async () => reply.resolve({ mistakes: { text: "Green is unavailable." } }));

  expect(valueOf("Text")).toBe("Blue");
  expect(screen.queryByText("Green is unavailable.")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  await press("Colleague");
  expect(valueOf("Text")).toBe("Red");
});

test("only errors for values still in the form survive a late refusal", async () => {
  const reply = Promise.withResolvers<Refused<Product>>();
  show(<Editor save={() => reply.promise} />);
  await type("Title", "Shirt");
  await type("Text", "Green");
  await press("Save");
  await type("Text", "Yellow");
  await act(async () =>
    reply.resolve({ mistakes: { title: "Duplicate title.", text: "Green is unavailable." } }),
  );

  expect(screen.getByText("Duplicate title.")).toBeTruthy();
  expect(screen.queryByText("Green is unavailable.")).toBeNull();
  expect(valueOf("Text")).toBe("Yellow");
});

test("a refused title receives focus and can be corrected and saved", async () => {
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

test("a nested error focuses the refused row and a retry sends only the corrected list", async () => {
  const saved: Partial<{ title: string; answers: string[] }>[] = [];
  function Question() {
    const form = useForm({
      saved: { title: "Preferred time", answers: ["Morning", "Afternoon"] },
      save: async ({ answers }, changes) => {
        if (answers[1] === "Morning") return { mistakes: { "answers.1": "Duplicate answer." } };
        saved.push(changes);
        return undefined;
      },
    });
    const { value, onChange } = form.field("answers");
    return (
      <Page title="Question">
        <Form form={form}>
          <TextField label="Title" {...form.field("title")} />
          {value.map((answer, index) => (
            <TextField
              key={index}
              label={`Answer ${index + 1}`}
              value={answer}
              onChange={(next) => onChange(value.with(index, next))}
              error={form.mistakeAt(`answers.${index}`)}
            />
          ))}
        </Form>
      </Page>
    );
  }

  show(<Question />);
  await type("Answer 2", "Morning");
  await press("Save");
  const field = screen.getByLabelText("Answer 2");
  expect(document.activeElement).toBe(field);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("textbox", { name: "Answer 2", description: "Duplicate answer." })).toBe(
    field,
  );

  await type("Answer 2", "Evening");
  expect(screen.queryByText("Duplicate answer.")).toBeNull();
  await press("Save");
  expect(saved).toEqual([{ answers: ["Morning", "Evening"] }]);
});

function TwoForms({ onSend }: { onSend: (what: string) => void | Promise<void> }) {
  const about = useForm({
    saved: { title: "Kurta" },
    save: async ({ title }) => onSend(title),
  });
  const sale = useForm<{ price: number | null; from: string | null }>({
    saved: { price: 1899_00, from: "2026-12-28" },
    required: ["price"],
    save: async ({ price, from }) => onSend(`${price} from ${from}`),
  });
  return (
    <Page
      title="Product"
      aside={
        <Form form={sale}>
          <MoneyField label="Price" currency="INR" {...sale.field("price")} />
          <DateField label="From" {...sale.field("from")} />
        </Form>
      }
    >
      <Form form={about}>
        <TextField label="Title" {...about.field("title")} />
      </Form>
    </Page>
  );
}

test("an empty required price blocks saving both the title and the price", async () => {
  const sent: string[] = [];
  show(<TwoForms onSend={(what) => void sent.push(what)} />);
  await type("Title", "Long kurta");
  await type("Price", "");
  await press("Save");
  expect(sent).toEqual([]);

  await type("Price", "2,499.50");
  await press("Save");
  expect(sent.toSorted()).toEqual(["249950 from 2026-12-28", "Long kurta"]);
});

test("an undo in the second section survives while the first section saves", async () => {
  const title = Promise.withResolvers<void>();
  const prices: string[] = [];
  show(
    <TwoForms
      onSend={(what) => {
        if (what === "Long kurta") return title.promise;
        prices.push(what);
      }}
    />,
  );
  await type("Title", "Long kurta");
  await type("Price", "2000");
  await press("Save");
  expect(prices).toEqual([]);
  await type("Price", "1899");
  await act(async () => title.resolve());
  expect(prices).toEqual(["200000 from 2026-12-28"]);

  await press("Save");
  expect(prices).toEqual(["200000 from 2026-12-28", "189900 from 2026-12-28"]);
});

test("retrying a failed price change does not resubmit the saved title", async () => {
  const saved: string[] = [];
  let offline = true;
  show(
    <TwoForms
      onSend={(value) => {
        if (offline && value === "200000 from 2026-12-28") throw new Error("Connection lost");
        saved.push(value);
      }}
    />,
  );
  await type("Title", "Long kurta");
  await type("Price", "2000");
  await press("Save");
  expect(
    within(screen.getByRole("form", { name: "Save this page" })).getByRole("alert").textContent,
  ).toContain("Connection lost");
  expect(saved).toEqual(["Long kurta"]);

  offline = false;
  await press("Save");
  expect(saved).toEqual(["Long kurta", "200000 from 2026-12-28"]);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("submitting a field or pressing Ctrl+S focuses Publish without publishing", async () => {
  const published: string[] = [];
  show(
    <Editor
      save={async ({ title }) => void published.push(title)}
      saving={{
        submit: "Publish",
        needsPerson: { kind: "publish", consequence: "Visitors see it at once." },
      }}
    />,
  );
  await type("Title", "My kurta");
  const title = screen.getByLabelText<HTMLInputElement>("Title");
  controlTimeouts();
  for (const key of [
    () => title.form?.requestSubmit(),
    () => fireEvent.keyDown(title, { key: "s", code: "KeyS", ctrlKey: true }),
  ]) {
    act(() => title.focus());
    act(() => void key());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(published).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Publish" }));
  }
  await press("Publish");
  expect(published).toEqual(["My kurta"]);
});

test("a text field describes how many characters exceed its limit", async () => {
  controlTimeouts();
  show(<TextField label="Name" value="Aurelia" maxLength={5} onChange={() => {}} />);
  await act(() => vi.advanceTimersByTimeAsync(250));
  const field = screen.getByRole("textbox", { name: "Name", description: /2/u });
  expect(field.getAttribute("aria-invalid")).toBe("true");
});

test("a number field names its exact limit, which has more places than it accepts", async () => {
  controlTimeouts();
  function Dose() {
    const [value, setValue] = useState<number | null>(null);
    return (
      <NumberField label="Dose" decimals={4} max={1.23456} value={value} onChange={setValue} />
    );
  }
  show(<Dose />);
  await type("Dose", "1.2346");
  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(screen.getByText("At most 1.23456.")).toBeTruthy();
});

test("an impossible sale date blocks every section until corrected", async () => {
  const sent: string[] = [];
  show(<TwoForms onSend={(what) => void sent.push(what)} />);
  await type("Title", "Long kurta");
  await type("From", "31/02/2027");
  await press("Save");
  expect(sent).toEqual([]);
  expect(document.activeElement).toBe(screen.getByLabelText("From"));
  expect(screen.getByLabelText("From").getAttribute("aria-invalid")).toBe("true");

  await type("Price", "2000");
  await press("Save");
  expect(sent).toEqual([]);
  await type("From", "28/02/2027");
  await press("Save");
  expect(sent.toSorted()).toEqual(["200000 from 2027-02-28", "Long kurta"]);
});

test.each([
  { currency: "JPY", typed: "1200", stored: 1200 },
  { currency: "KWD", typed: "12.345", stored: 12_345 },
  { currency: "GBP", typed: "19.99", stored: 1999 },
])("an amount in $currency is stored in its smallest unit", async ({ currency, typed, stored }) => {
  const amounts: (number | null)[] = [];
  function Price() {
    const form = useForm<{ amount: number | null }>({
      saved: { amount: null },
      save: async ({ amount }) => {
        amounts.push(amount);
      },
    });
    return (
      <Page title="Product">
        <Form form={form}>
          <MoneyField label="Price" currency={currency} {...form.field("amount")} />
        </Form>
      </Page>
    );
  }
  show(<Price />);
  await type("Price", typed);
  await press("Save");
  expect(amounts).toEqual([stored]);
});

const reasons = [{ value: "wrong", label: "It was wrong" }];

function Refund({ onRefund }: { onRefund: (amount: number | null) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<{ amount: number | null }>({
    saved: { amount: 50_00 },
    save: async ({ amount }) => onRefund(amount),
  });
  return (
    <>
      <Button label="Open" onAction={() => setIsOpen(true)} />
      <FormDialog
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        form={form}
        title="Refund"
        submit="Send it"
        done="Refunded"
        needsPerson={{ kind: "refund", consequence: "It goes back to their card." }}
      >
        <MoneyField label="Amount" currency="GBP" max={50_00} {...form.field("amount")} />
        <RadioField label="Why?" choices={reasons} value="wrong" onChange={() => {}} />
      </FormDialog>
    </>
  );
}

test("holding Enter from the amount or reason focuses Send without refunding", async () => {
  const refunded: (number | null)[] = [];
  show(<Refund onRefund={(amount) => void refunded.push(amount)} />);
  await press("Open");
  const amount = screen.getByLabelText<HTMLInputElement>("Amount");
  const button = screen.getByRole("button", { name: "Send it" });
  for (const field of [amount, screen.getByRole("radio", { name: "It was wrong" })]) {
    field.focus();
    // What a browser does with this key, and jsdom doesn't.
    fireEvent.keyDown(field, { key: "Enter" });
    act(() => amount.form?.requestSubmit(button));
    expect(document.activeElement).toBe(button);
    if (fireEvent.keyDown(button, { key: "Enter", repeat: true })) fireEvent.click(button);
    fireEvent.keyUp(button, { key: "Enter" });
    await settle();
    expect(refunded).toEqual([]);
  }
  await press("Send it");
  expect(refunded).toEqual([50_00]);
});

test("Close and Cancel keep a refund draft unless the person confirms discard", async () => {
  show(<Refund onRefund={() => {}} />);
  await press("Open");
  expect(document.activeElement).toBe(screen.getByLabelText("Amount"));
  await type("Amount", "20");
  for (const way of ["Close", "Cancel"]) {
    await press(way);
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
    );
    await settle();
    expect(valueOf("Amount")).toBe("£20.00");
  }
  await press("Close");
  await press("Leave");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("an excessive refund shows the limit and only sends the corrected amount", async () => {
  const refunded: (number | null)[] = [];
  show(<Refund onRefund={(amount) => void refunded.push(amount)} />);
  await press("Open");
  fireEvent.input(screen.getByLabelText("Amount"), { target: { value: "70" } });
  await press("Send it");
  expect(refunded).toEqual([]);
  expect(screen.getByRole("textbox", { name: "Amount", description: /£50\.00/u })).toBe(
    document.activeElement,
  );

  await type("Amount", "30");
  await press("Send it");
  expect(refunded).toEqual([30_00]);
});

test("a missing concert time is reported only after leaving the entire field", async () => {
  controlTimeouts();
  show(<MomentField label="Concert" value={null} onChange={() => {}} />);
  const day = screen.getByLabelText("Concert: day");
  act(() => day.focus());
  fireEvent.input(day, { target: { value: "28/12/2026" } });
  act(() => screen.getByRole("spinbutton", { name: "hour" }).focus());
  await act(() => vi.advanceTimersByTimeAsync(250));
  const isSeen = () => screen.queryAllByText("Add a time.").length > 0;
  expect(isSeen()).toBe(false);
  act(() => screen.getByRole("spinbutton", { name: "hour" }).blur());
  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(isSeen()).toBe(true);
});

test("changing country replaces only the dial code of a pasted phone number", async () => {
  const saved: string[] = [];
  function Phone() {
    const form = useForm({
      saved: { phone: "" },
      save: async ({ phone }) => {
        saved.push(phone);
      },
    });
    return (
      <Page title="Customer">
        <Form form={form}>
          <PhoneField label="Phone" country="MU" {...form.field("phone")} />
        </Form>
      </Page>
    );
  }
  show(<Phone />);
  await type("Phone", "+44 7700 900123");
  await press("Save");
  expect(saved).toEqual(["+447700900123"]);
  fireEvent.click(screen.getByRole("combobox", { name: "Country code" }));
  fireEvent.click(await screen.findByRole("option", { name: "India" }));
  await press("Save");
  expect(saved).toEqual(["+447700900123", "+917700900123"]);
});

test("accepting a colleague's address replaces the entire optional draft", async () => {
  const mine = {
    country: "GB",
    line1: "1 Mill Lane",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS1 1AA",
  };
  const theirs = { ...mine, line1: "2 Mill Lane" };
  function Delivery() {
    const [address, setAddress] = useState(mine);
    const form = useForm({ saved: { address }, save: async () => {} });
    return (
      <Page title="Order">
        <Button label="Colleague" onAction={() => setAddress(theirs)} />
        <Form form={form}>
          <AddressField label="Deliver to" {...form.field("address")} />
        </Form>
      </Page>
    );
  }
  show(<Delivery />);
  await settle();
  expect(screen.getByLabelText("Town or city").getAttribute("aria-required")).toBe("false");
  await type("Town or city", "York");
  await press("Colleague");
  await press("Use saved value");
  expect([valueOf("Street and number"), valueOf("Town or city")]).toEqual(["2 Mill Lane", "Leeds"]);
});

function Delivery({ sent }: { sent: Place[] }) {
  const form = useForm({
    saved: {
      address: { country: "IN", line1: "", line2: "", city: "", region: "", postcode: "" },
    },
    save: async ({ address }) => void sent.push(address),
  });
  return (
    <Page title="Order">
      <Form form={form}>
        <AddressField label="Deliver to" {...form.field("address")} isRequired />
      </Form>
    </Page>
  );
}

test("a corrected PIN identifies Rajasthan and lets the address save", async () => {
  const sent: Place[] = [];
  show(<Delivery sent={sent} />);
  await screen.findByLabelText("PIN code");
  await type("Street and number", "14 Civil Lines");
  await type("Town or city", "Jaipur");
  await type("PIN code", "3020");
  await press("Save");
  expect(sent).toEqual([]);
  const pin = screen.getByRole("textbox", { name: "PIN code", description: /\b\d{6}\b/u });
  expect(pin.getAttribute("aria-invalid")).toBe("true");

  await type("PIN code", "302006");
  expect(screen.getByRole("combobox", { name: "State" }).textContent).toContain("Rajasthan");
  await press("Save");
  expect(sent).toMatchObject([{ country: "IN", region: "RJ", postcode: "302006" }]);
});

test("a country change waits for the address rules even after a failed lookup", async () => {
  const sent: Place[] = [];
  const lookup = Promise.withResolvers<void>();
  let offline = true;
  show(<Delivery sent={sent} />, async (country) => {
    if (country === "GB" && offline) await lookup.promise;
    return loadPlaceForm(country);
  });
  await screen.findByLabelText("PIN code");
  await type("Street and number", "1 Mill Lane");
  fireEvent.click(screen.getByRole("combobox", { name: "Country" }));
  fireEvent.click(await screen.findByRole("option", { name: "United Kingdom" }));
  await press("Save");
  expect(sent).toEqual([]);

  await act(async () => lookup.reject(new Error("Connection lost")));
  expect(screen.getByText("Connection lost")).toBeTruthy();
  await press("Save");
  expect(sent).toEqual([]);
  offline = false;
  await press("Try again");
  await screen.findByLabelText("Postcode");
  expect(valueOf("Street and number")).toBe("1 Mill Lane");
  await type("Town or city", "Leeds");
  await type("Postcode", "LS1 1AA");
  await press("Save");
  expect(sent).toMatchObject([{ country: "GB", city: "Leeds", postcode: "LS1 1AA" }]);
});

/** A page whose dialog takes away the button that opened it. */
function PhoneCode() {
  const [isOn, setIsOn] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm({ saved: { code: "" }, save: async () => setIsOn(true) });
  return (
    <main tabIndex={-1}>
      {isOn ? <p>On</p> : <Button label="Set it up" onAction={() => setIsOpen(true)} />}
      <FormDialog
        form={form}
        title="Phone code"
        submit="Connect"
        done="Connected"
        isOpen={isOpen}
        onOpenChange={setIsOpen}
      >
        <TextField label="Code" {...form.field("code")} />
      </FormDialog>
    </main>
  );
}

test("Enter selects a country whose name starts with the query before a partial match", async () => {
  function Where() {
    const [address, setAddress] = useState({
      country: "",
      line1: "",
      line2: "",
      city: "",
      region: "",
      postcode: "",
    });
    return <AddressField label="Where" value={address} onChange={setAddress} />;
  }
  show(<Where />);
  fireEvent.click(screen.getByRole("combobox", { name: "Country" }));
  await settle();
  await type("Search", "india");
  expect(screen.getAllByRole("option")[0]).toBe(screen.getByRole("option", { name: "India" }));
  expect(screen.getByRole("option", { name: /Indian Ocean/u })).toBeTruthy();
  fireEvent.keyDown(screen.getByLabelText("Search"), { key: "Enter" });
  await settle();
  expect(screen.getByRole("combobox", { name: "Country" }).textContent).toContain("India");
});

test("dismissing a notice keeps keyboard focus on the page after its button disappears", async () => {
  function Notice() {
    const [visible, setVisible] = useState(true);
    return (
      <main tabIndex={-1}>
        {visible && <Button label="Dismiss" onAction={() => setVisible(false)} />}
      </main>
    );
  }
  show(<Notice />);
  const button = screen.getByRole("button", { name: "Dismiss" });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
});

test("closing a successful dialog returns focus to main when its trigger is gone", async () => {
  show(<PhoneCode />);
  await press("Set it up");
  await type("Code", "123456");
  await press("Connect");
  expect(screen.getByText("On")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
});

test("the first contacts can be distinguished by phone and selected without typing", async () => {
  const people = [
    { value: "lead", label: "Asha Rao", hint: "+91 98400 11111" },
    { value: "guest", label: "Asha Rao", hint: "+91 98400 22222" },
  ];
  const picked: string[] = [];
  show(
    <PickField
      label="Singer"
      search={async () => ({ items: people, hasMore: false })}
      value={null}
      onChange={(person) => {
        if (person) picked.push(person.value);
      }}
    />,
  );
  await press("Show the list: Singer");
  fireEvent.click(await screen.findByRole("option", { name: /Asha Rao.*22222/u }));
  expect(picked).toEqual(["guest"]);
});

test("inserting a name preserves the surrounding text and places the caret after the name", async () => {
  function Greeting() {
    const [text, setText] = useState("Hello , welcome");
    const pieces = [{ label: "Name", text: "{name}" }];
    return <TextField label="Greeting" value={text} onChange={setText} pieces={pieces} />;
  }
  show(<Greeting />);
  const field = screen.getByLabelText<HTMLInputElement>("Greeting");
  field.setSelectionRange(6, 6);
  await press("Insert into Greeting");
  await press("Name", { role: "menuitem" });
  expect(field.value).toBe("Hello {name}, welcome");
  expect(document.activeElement).toBe(field);
  expect(field.selectionStart).toBe("Hello {name}".length);
});

test("editing the link on an existing resource saves its new destination", async () => {
  const links: string[] = [];
  function Resources() {
    const form = useForm({
      saved: {
        resource: { id: "brochure", name: "Brochure", url: "https://school.example/spring" },
      },
      save: async ({ resource }) => {
        links.push(resource.url);
      },
    });
    const { value, onChange } = form.field("resource");
    return (
      <Page title="Course">
        <Form form={form}>
          <TextField
            type="url"
            label={value.name}
            value={value.url}
            onChange={(url) => onChange({ ...value, url })}
          />
        </Form>
      </Page>
    );
  }
  show(<Resources />);
  await type("Brochure", "https://school.example/autumn");
  expect(valueOf("Brochure")).toBe("https://school.example/autumn");
  await press("Save");
  expect(links).toEqual(["https://school.example/autumn"]);
});

test("a skipped hour blocks saving an optional concert time without clearing it", async () => {
  const saved: (string | null)[] = [];
  function Concert() {
    const form = useForm<{ at: string | null }>({
      saved: { at: "2027-03-27T01:30" },
      save: async ({ at }) => {
        saved.push(at);
      },
    });
    return (
      <UiClock clock={{ locale: "en-GB", timeZone: "Europe/London" }}>
        <Page title="Concert">
          <Form form={form}>
            <MomentField label="Starts" {...form.field("at")} />
          </Form>
        </Page>
      </UiClock>
    );
  }
  show(<Concert />);
  const date = screen.getByLabelText("Starts: day");
  const changeDay = (value: string) => {
    fireEvent.input(date, { target: { value } });
    fireEvent.blur(date);
  };
  changeDay("26/03/2027");
  changeDay("28/03/2027");
  await press("Save");
  expect(await screen.findByText(/clocks skip/u)).toBeDefined();
  expect(saved).toEqual([]);
  changeDay("29/03/2027");
  await press("Save");
  expect(saved).toEqual(["2027-03-29T01:30"]);
});

test("a market finds a country by its name without the accents", async () => {
  function Market() {
    const [countries, setCountries] = useState<readonly string[]>([]);
    return <CountriesField label="Countries" value={countries} onChange={setCountries} />;
  }
  show(<Market />);
  const search = screen.getByRole("combobox", { name: "Countries" });
  fireEvent.input(search, { target: { value: "reunion" } });
  fireEvent.click(await screen.findByRole("option", { name: "Réunion" }));
  expect(await screen.findByRole("button", { name: "Remove Réunion" })).toBeTruthy();
});

test.each([
  { language: "en-GB", typed: "12,50", stored: 1250, shown: "£12.50" },
  { language: "en-GB", typed: "1,250", stored: 125_000, shown: "£1250.00" },
  { language: "de-DE", typed: "1.25", stored: 125, shown: "1,25 £" },
  { language: "de-DE", typed: "1.250,5", stored: 125_050, shown: "1250,50 £" },
  { language: "fr-FR", typed: "1 250,50 £GB", stored: 125_050, shown: "1250,50 £GB" },
])(
  "reads $typed in $language and shows the same amount again",
  async ({ language, typed, stored, shown }) => {
    const amounts: (number | null)[] = [];
    function Price() {
      const [value, setValue] = useState<number | null>(null);
      const change = (next: number | null) => {
        amounts.push(next);
        setValue(next);
      };
      return (
        <UiClock clock={{ locale: language, timeZone: "UTC" }}>
          <MoneyField label="Price" currency="GBP" value={value} onChange={change} />
        </UiClock>
      );
    }
    show(<Price />);
    await type("Price", typed);
    const field = screen.getByLabelText<HTMLInputElement>("Price");
    fireEvent.blur(field);
    expect(amounts.at(-1)).toBe(stored);
    expect(field.value.replaceAll(/\s/gu, " ")).toBe(shown);
  },
);

test.each(["1,2,5,0", "19.999", "€20", "-5", "12abc"])(
  "keeps the saved price and the text %j, and saves nothing until it is corrected",
  async (typed) => {
    const sent: string[] = [];
    show(<TwoForms onSend={(what) => void sent.push(what)} />);
    await type("Title", "Long kurta");
    await type("Price", typed);
    fireEvent.blur(screen.getByLabelText("Price"));
    await press("Save");
    expect(sent).toEqual([]);
    const field = screen.getByLabelText<HTMLInputElement>("Price");
    expect(field.value).toBe(typed);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    await type("Price", "2,499.50");
    await press("Save");
    expect(sent.toSorted()).toEqual(["249950 from 2026-12-28", "Long kurta"]);
  },
);

test("steps a price by a penny or a pound, and never below nothing", async () => {
  function Price() {
    const [value, setValue] = useState<number | null>(101);
    return <MoneyField label="Price" currency="GBP" value={value} onChange={setValue} />;
  }
  show(<Price />);
  const field = screen.getByLabelText<HTMLInputElement>("Price");
  const after = (key: string, shiftKey = false) => {
    fireEvent.keyDown(field, { key, shiftKey });
    return field.value;
  };
  expect(after("ArrowUp")).toBe("£1.02");
  expect(after("ArrowDown", true)).toBe("£0.02");
  expect(after("PageDown")).toBe("£0.00");
});

test("discards a price that can't be read together with the other changes", async () => {
  show(<TwoForms onSend={() => {}} />);
  await type("Title", "Long kurta");
  await type("Price", "12.505");
  await press("Discard");
  expect(valueOf("Title")).toBe("Kurta");
  expect(valueOf("Price")).toBe("₹1899.00");
});

test("returns to the earlier price while a text can't be read, and not to its first digits", async () => {
  const amounts: (number | null)[] = [];
  function Price() {
    const [value, setValue] = useState<number | null>(1200);
    const change = (next: number | null) => {
      amounts.push(next);
      setValue(next);
    };
    return <MoneyField label="Price" currency="JPY" value={value} onChange={change} />;
  }
  show(<Price />);
  const field = screen.getByLabelText("Price");
  for (const value of ["12", "12.", "12.5"]) fireEvent.input(field, { target: { value } });
  await settle();
  expect(amounts.at(-1)).toBe(1200);
  expect(valueOf("Price")).toBe("12.5");
});

test("forgets a text in another currency instead of giving it the new one", async () => {
  function Price() {
    const [currency, setCurrency] = useState("GBP");
    const [value, setValue] = useState<number | null>(25_00);
    return (
      <>
        <Button
          label="Sell in yen"
          onAction={() => {
            setCurrency("JPY");
            setValue(4800);
          }}
        />
        <MoneyField label="Price" currency={currency} value={value} onChange={setValue} />
      </>
    );
  }
  show(<Price />);
  await type("Price", "12.505");
  await press("Sell in yen");
  expect(screen.getByLabelText<HTMLInputElement>("Price").value).toBe("JP¥4800");
});

test("an arrow key leaves the largest numbers as they are", () => {
  function Fields() {
    const [count, setCount] = useState<number | null>(1e300);
    const [price, setPrice] = useState<number | null>(Number.MAX_SAFE_INTEGER);
    return (
      <>
        <NumberField label="Count" decimals={2} value={count} onChange={setCount} />
        <MoneyField label="Price" currency="GBP" value={price} onChange={setPrice} />
      </>
    );
  }
  show(<Fields />);
  for (const label of ["Count", "Price"]) {
    const before = valueOf(label);
    fireEvent.keyDown(screen.getByLabelText(label), { key: "ArrowUp" });
    fireEvent.keyDown(screen.getByLabelText(label), { key: "PageUp" });
    expect(valueOf(label)).toBe(before);
  }
});
