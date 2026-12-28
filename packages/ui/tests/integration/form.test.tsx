import {
  AddressField,
  Button,
  DateField,
  Form,
  FormDialog,
  MomentField,
  MoneyField,
  Page,
  PhoneField,
  PickField,
  RadioField,
  TextField,
  useForm,
  type Refused,
  type SavingOptions,
} from "@repo/ui";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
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

test("what a colleague saves shows, except where somebody typed", async () => {
  show(<Editor />);
  await type("Title", "My kurta");
  await press("Colleague");
  expect([valueOf("Title"), valueOf("Text")]).toEqual(["My kurta", "Red"]);

  await press("Use saved value");
  expect(valueOf("Title")).toBe("Long kurta");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

/** The same form in a window that somebody makes wider. */
function Turned({ narrow }: { narrow: null | undefined }) {
  const [isWide, setIsWide] = useState(false);
  const form = useForm({ saved: { title: "Kurta" }, save: async () => {} });
  return (
    <Page title="Product" preview={isWide ? <p>The page</p> : narrow}>
      <Button label="Turn" onAction={() => setIsWide(true)} />
      <Form form={form}>
        <TextField label="Title" {...form.field("title")} />
      </Form>
    </Page>
  );
}

test("a wider window leaves the field that somebody types in, and the button that saves", async () => {
  const { unmount } = show(<Turned narrow={null} />);
  await type("Title", "My kurta");
  const field = screen.getByLabelText("Title");
  await press("Turn");
  expect(screen.getByLabelText("Title")).toBe(field);
  unmount();

  // Also when the fields have to move.
  show(<Turned narrow={undefined} />);
  await type("Title", "My kurta");
  await press("Turn");
  expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
});

test("somebody who types the old value again sees what a colleague saves later", async () => {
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
  expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
    "Duplicate answer.",
  );

  await type("Answer 2", "Evening");
  expect(screen.queryByText("Duplicate answer.")).toBeNull();
  await press("Save");
  expect(saved).toEqual([{ answers: ["Morning", "Evening"] }]);
});

function TwoForms({ onSend }: { onSend: (what: string) => void | Promise<void> }) {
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

test("nothing of a page is sent while a form in its narrow column has a mistake", async () => {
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

test("an undo in the second section survives while the first section saves", async () => {
  const title = Promise.withResolvers<void>();
  const prices: string[] = [];
  show(
    <TwoForms
      onSend={(what) => {
        if (what === "title") return title.promise;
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

test("no key publishes, only a press on the button", async () => {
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
  for (const key of [
    () => title.form?.requestSubmit(),
    () => fireEvent.keyDown(title, { key: "s", code: "KeyS", ctrlKey: true }),
  ]) {
    act(() => void key());
    await settle(10);
    expect(published).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Publish");
  }
  await press("Publish");
  expect(published).toEqual(["My kurta"]);
});

test("whoever hears a field hears its mistake with it, also one that no form has checked", async () => {
  show(<TextField label="Name" value="Aurelia" maxLength={5} onChange={() => {}} />);
  const field = screen.getByLabelText("Name");
  await settle(250);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  const described = field.getAttribute("aria-describedby") ?? "";
  expect(document.getElementById(described)?.textContent).toMatch(/2/u);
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
  expect(sent.toSorted()).toEqual(["200000 from 2027-02-28", "title"]);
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

test("Enter in a field of a dialog that moves money only leads to its button", async () => {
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
    fireEvent.keyUp(button, { key: "Enter" });
    await settle();
    expect(refunded).toEqual([]);
    expect(document.activeElement).toBe(button);
  }
  // Whoever holds it down has the focus on the button by then, and hasn't pressed that.
  expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
  await press("Send it");
  expect(refunded).toEqual([50_00]);
});

test("every way to close a dialog asks before it loses what somebody typed", async () => {
  show(<Refund onRefund={() => {}} />);
  await press("Open");
  expect(document.activeElement).toBe(screen.getByLabelText("Amount"));
  await type("Amount", "20");
  for (const way of ["Close", "Cancel"]) {
    await press(way);
    expect(screen.getByRole("alertdialog").textContent).toContain("Leave without saving?");
    fireEvent.click(within(screen.getByRole("alertdialog")).getByText("Cancel"));
    await settle();
    expect(valueOf("Amount")).toBe("£20.00");
  }
  await press("Close");
  await press("Leave");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("an amount above the limit is refused, and not made smaller in silence", async () => {
  const refunded: (number | null)[] = [];
  show(<Refund onRefund={(amount) => void refunded.push(amount)} />);
  await press("Open");
  fireEvent.input(screen.getByLabelText("Amount"), { target: { value: "70" } });
  await press("Send it");
  expect(refunded).toEqual([]);
  expect(screen.getByText("At most £50.00.").className).not.toMatch(/^hidden$/u);

  await type("Amount", "30");
  await press("Send it");
  expect(refunded).toEqual([30_00]);
});

test("going from the day to its time isn't leaving the field", async () => {
  show(<MomentField label="Concert" value={null} onChange={() => {}} />);
  const day = screen.getByLabelText("Concert: day");
  act(() => day.focus());
  fireEvent.input(day, { target: { value: "28/12/2026" } });
  act(() => screen.getByRole("spinbutton", { name: "hour" }).focus());
  await settle(250);
  const isSeen = () => screen.queryAllByText("Add a time.").length > 0;
  expect(isSeen()).toBe(false);
  act(() => screen.getByRole("spinbutton", { name: "hour" }).blur());
  await settle(250);
  expect(isSeen()).toBe(true);
});

test("another country keeps the digits of a number that was pasted with its code", async () => {
  const numbers: string[] = [];
  function Phone() {
    const [value, setValue] = useState("");
    numbers.push(value);
    return <PhoneField label="Phone" country="MU" value={value} onChange={setValue} />;
  }
  show(<Phone />);
  await type("Phone", "+44 7700 900123");
  expect(numbers.at(-1)).toBe("+447700900123");
  fireEvent.click(screen.getByRole("combobox", { name: "Country code" }));
  await settle();
  fireEvent.click(screen.getByRole("option", { name: "France" }));
  await settle();
  expect(numbers.at(-1)).toBe("+337700900123");
});

test("an address that a colleague changed says so, and needs nothing if it is optional", async () => {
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

test("an address has the parts of its country, and isn't sent while one can't be right", async () => {
  const sent: string[] = [];
  function Delivery() {
    const form = useForm({
      saved: {
        address: { country: "IN", line1: "", line2: "", city: "", region: "", postcode: "" },
      },
      save: async ({ address }) => void sent.push(`${address.region} ${address.postcode}`),
    });
    return (
      <Page title="Order">
        <Form form={form}>
          <AddressField label="Deliver to" {...form.field("address")} isRequired />
        </Form>
      </Page>
    );
  }
  show(<Delivery />);
  await settle();
  await type("Street and number", "14 Civil Lines");
  await type("Town or city", "Jaipur");
  await type("PIN code", "3020");
  await press("Save");
  expect(sent).toEqual([]);
  expect(screen.getByText("Check this again. It should look like 110034.")).toBeTruthy();

  await type("PIN code", "302006");
  expect(screen.getByRole("combobox", { name: "State" }).textContent).toContain("Rajasthan");
  await press("Save");
  expect(sent).toEqual(["RJ 302006"]);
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

test("the search of a long list has the names that begin with the text first", async () => {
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
  const names = screen.getAllByRole("option").map(({ textContent }) => textContent);
  expect(names).toEqual(["India", "British Indian Ocean Territory"]);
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

test("a dialog leaves the focus in the page when the button that opened it is gone", async () => {
  show(<PhoneCode />);
  await press("Set it up");
  await type("Code", "123456");
  await press("Connect");
  await settle();
  expect(screen.getByText("On")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a list of what only the server knows has the first ones before anybody types", async () => {
  const people = [{ value: "asha", label: "Asha Rao", hint: "+91 98400 11111" }];
  show(
    <PickField
      label="Singer"
      search={async () => ({ items: people, hasMore: false })}
      value={null}
      onChange={() => {}}
    />,
  );
  await press("Show the list: Singer");
  expect(screen.queryByText("Nothing found")).toBeNull();
  expect((await screen.findByRole("option")).textContent).toBe("Asha Rao+91 98400 11111");
});

test("a value goes in where somebody left the cursor, and they can write on behind it", async () => {
  function Greeting() {
    const [text, setText] = useState("Hello , welcome");
    const pieces = [{ label: "Name", text: "{name}" }];
    return <TextField label="Greeting" value={text} onChange={setText} pieces={pieces} />;
  }
  show(<Greeting />);
  const field = screen.getByLabelText<HTMLInputElement>("Greeting");
  field.setSelectionRange(6, 6);
  await press("Insert into Greeting");
  await press("Name");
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
