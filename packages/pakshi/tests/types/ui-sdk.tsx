import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@ui-sdk/react/select";
import { Textarea } from "@ui-sdk/react/textarea";
import { action, field } from "pakshi";
import { ActionForm } from "pakshi/react";

const enrol = action({
  input: {
    courseId: field.text(),
    name: field.text(),
    amount: field.money({ currency: "GBP" }),
    starts: field.date(),
    note: field.text({ multiline: true, optional: true }),
    level: field.select({ options: ["New", "Old"], default: "New" }),
    days: field.select({ options: ["Mon", "Tue"], many: true }),
    letters: field.boolean(),
  },
  run: () => {},
});

/** What a form gives for an input also fits the components of ui-sdk. The compiler alone reads this. */
export const Enrol = () => (
  <ActionForm action={enrol} values={{ courseId: "1" }} thanks="See you there!">
    {(form) => (
      <>
        <Field invalid={form.errors.name !== undefined}>
          <FieldLabel>Name</FieldLabel>
          <Input {...form.field("name")} />
          <FieldError>{form.errors.name}</FieldError>
        </Field>
        <Input {...form.field("amount")} />
        <Input {...form.field("starts")} />
        <Textarea {...form.field("note")} />
        <Select {...form.field("level")}>
          <SelectTrigger />
          <SelectContent>
            <SelectItem value="New">New</SelectItem>
          </SelectContent>
        </Select>
        <Checkbox {...form.option("days", "Mon")}>
          <CheckboxIndicator />
        </Checkbox>
        <Checkbox {...form.field("letters")}>
          <CheckboxIndicator />
        </Checkbox>
        <input {...form.field("name")} />
        <textarea {...form.field("note")} />
        <select {...form.field("level")} />
      </>
    )}
  </ActionForm>
);
