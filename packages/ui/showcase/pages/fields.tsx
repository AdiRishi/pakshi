import {
  CheckField,
  ChecksField,
  DateField,
  DateRangeField,
  FieldRow,
  Fields,
  Form,
  LongTextField,
  MomentField,
  MoneyField,
  NumberField,
  Page,
  PasswordField,
  PhoneField,
  PickField,
  RadioField,
  Saving,
  SelectField,
  SwitchField,
  TextField,
  TimeField,
  useForm,
  type Days,
  type Found,
} from "@repo/ui";

import { findBuyers, wait } from "../data/server.ts";

interface Everything {
  readonly name: string;
  readonly email: string;
  readonly password: string;
  readonly about: string;
  readonly weight: number | null;
  readonly rupees: number | null;
  readonly yen: number | null;
  readonly dinars: number | null;
  readonly plan: string | null;
  readonly billing: "monthly" | "yearly" | null;
  readonly days: readonly string[];
  readonly agrees: boolean;
  readonly isOpen: boolean;
  readonly born: string | null;
  readonly stay: Days | null;
  readonly opens: string | null;
  readonly starts: string | null;
  readonly phone: string;
  readonly customer: Found | null;
}

export function FieldsPage() {
  const form = useForm<Everything>({
    saved: {
      name: "",
      email: "tom@",
      password: "",
      about: "",
      weight: 1.25,
      rupees: 1899_00,
      yen: 1200,
      dinars: 12_500,
      plan: null,
      billing: "monthly",
      days: ["mon"],
      agrees: false,
      isOpen: true,
      born: "1990-02-14",
      stay: ["2026-12-28", "2027-01-02"],
      opens: "09:30",
      starts: "2026-12-31T19:00",
      phone: "+23057123456",
      customer: null,
    },
    required: ["name", "email", "plan", "customer"],
    check: ({ email }) =>
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email) ? {} : { email: "Write it like tom@example.com." },
    save: async ({ name }) => {
      await wait(500);
      return name === "Tom" ? { mistakes: { name: "There is a Tom already." } } : undefined;
    },
  });
  return (
    <Page title="Fields">
      <Saving done="Saved" isNew>
        <div className="max-w-2xl">
          <Form form={form}>
            <Fields
              title="Text"
              description="Press Save to see what is missing. The name “Tom” is taken."
            >
              <TextField label="Name" {...form.field("name")} />
              <TextField type="email" label="Email" {...form.field("email")} />
              <PasswordField
                label="Password"
                autoComplete="new-password"
                {...form.field("password")}
              />
              <LongTextField
                label="About you"
                hint="Visitors see this."
                maxLength={280}
                {...form.field("about")}
              />
            </Fields>
            <Fields title="Numbers and money">
              <FieldRow>
                <NumberField
                  label="Weight"
                  unit="kg"
                  decimals={2}
                  min={0}
                  {...form.field("weight")}
                />
                <MoneyField label="Rupees" currency="INR" {...form.field("rupees")} />
                <MoneyField label="Yen" currency="JPY" {...form.field("yen")} />
                <MoneyField label="Kuwaiti dinars" currency="KWD" {...form.field("dinars")} />
              </FieldRow>
            </Fields>
            <Fields title="Choices">
              <SelectField
                label="Plan"
                choices={[
                  { value: "voice", label: "Voice, weekly" },
                  { value: "choir", label: "Choir" },
                  { value: "both", label: "Both" },
                ]}
                {...form.field("plan")}
              />
              <RadioField
                label="Pays"
                choices={[
                  {
                    value: "monthly",
                    label: "Every month",
                    hint: "£45, and you can stop at any time.",
                  },
                  { value: "yearly", label: "Once a year", hint: "£480, so one month is free." },
                ]}
                {...form.field("billing")}
              />
              <ChecksField
                label="Comes on"
                choices={[
                  { value: "mon", label: "Monday" },
                  { value: "tue", label: "Tuesday" },
                  { value: "wed", label: "Wednesday" },
                ]}
                {...form.field("days")}
              />
              <CheckField label="Agrees to the house rules" {...form.field("agrees")} />
              <SwitchField
                label="Open for bookings"
                hint="Visitors can book at once."
                {...form.field("isOpen")}
              />
              <PickField label="Customer" search={findBuyers} {...form.field("customer")} />
            </Fields>
            <Fields title="Days, times and phone numbers">
              <FieldRow>
                <DateField label="Born" max="2026-12-26" {...form.field("born")} />
                <TimeField label="Opens" {...form.field("opens")} />
              </FieldRow>
              <DateRangeField
                label="Holidays"
                presets={[{ label: "This week", days: ["2026-12-21", "2026-12-27"] }]}
                {...form.field("stay")}
              />
              <MomentField label="Concert" {...form.field("starts")} />
              <PhoneField label="Phone" country="MU" {...form.field("phone")} />
            </Fields>
          </Form>
        </div>
      </Saving>
    </Page>
  );
}
