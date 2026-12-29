import {
  CheckField,
  FormDialog,
  NumberField,
  pageAgent,
  TextField,
  useForm,
  type Refused,
} from "@repo/ui";
import { act, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";

import { press, show, type } from "./show.tsx";

interface Tracking {
  tracking: string;
  tellBuyer: boolean;
}

test("a tracking correction locks during Save and reopens for editing on refusal", async () => {
  const reply = Promise.withResolvers<Refused<Tracking>>();
  const sent: Tracking[] = [];
  function Correction() {
    const [open, setOpen] = useState(true);
    const form = useForm({
      saved: { tracking: "PX100", tellBuyer: true },
      save: async (values) => {
        sent.push(values);
        if (values.tracking === "PX101") return reply.promise;
        return undefined;
      },
    });
    return (
      <FormDialog
        form={form}
        isOpen={open}
        onOpenChange={setOpen}
        title="Correct tracking"
        submit="Save"
        done="Saved"
      >
        <TextField label="Tracking number" {...form.field("tracking")} />
        <CheckField label="Email Sophie" {...form.field("tellBuyer")} />
      </FormDialog>
    );
  }
  show(<Correction />);
  await type("Tracking number", "PX101");
  await press("Email Sophie", { role: "checkbox" });
  const tracking = screen.getByLabelText<HTMLInputElement>("Tracking number");
  const editable = () =>
    pageAgent()
      .snapshot()
      .filter(({ offPage, actions }) => !offPage && actions.length > 0)
      .map(({ label }) => label);
  expect(editable()).toEqual(expect.arrayContaining(["Tracking number", "Email Sophie"]));
  tracking.focus();
  await act(async () => {
    tracking.form?.requestSubmit();
    tracking.form?.requestSubmit();
  });
  const original = { tracking: "PX101", tellBuyer: false };
  expect(sent).toEqual([original]);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save", busy: true }));
  expect(editable()).not.toContain("Tracking number");
  expect(editable()).not.toContain("Email Sophie");
  await press("Save");
  expect(sent).toEqual([original]);

  await act(async () => reply.resolve({ mistakes: { tracking: "Number already in use" } }));
  const refused = screen.getByRole<HTMLInputElement>("textbox", {
    name: "Tracking number",
    description: "Number already in use",
  });
  expect(document.activeElement).toBe(refused);
  expect(refused.value).toBe("PX101");
  expect(screen.getByRole("checkbox", { name: "Email Sophie", checked: false })).toBeTruthy();
  await type("Tracking number", "PX102");
  await press("Email Sophie", { role: "checkbox" });
  await press("Save");
  expect(sent).toEqual([original, { tracking: "PX102", tellBuyer: true }]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a refund quote blocks submission while the quantity remains editable", async () => {
  const sent: { quantity: number | null; amount: number | null }[] = [];
  function Return({ amount }: { amount: number | null }) {
    const form = useForm<{ quantity: number | null }>({
      saved: { quantity: 1 },
      save: async ({ quantity }) => {
        sent.push({ quantity, amount });
      },
    });
    return (
      <FormDialog
        form={{ ...form, isReceiving: amount === null }}
        isOpen
        onOpenChange={() => {}}
        title="Return"
        submit="Refund"
      >
        <NumberField label="Shirts" hasSteps {...form.field("quantity")} />
      </FormDialog>
    );
  }
  const { rerender } = show(<Return amount={null} />);
  const field = screen.getByLabelText<HTMLInputElement>("Shirts");
  const edited = await pageAgent().act({
    steps: [{ ref: "Shirts", action: "setValue", args: [12] }],
  });
  expect(edited.ok).toBe(true);
  expect(field.value).toBe("12");
  await act(async () => field.form?.requestSubmit());
  await press("Refund");
  expect(sent).toEqual([]);
  expect(screen.getByRole("button", { name: "Refund", busy: true }).ariaDisabled).toBe("true");

  rerender(<Return amount={120_00} />);
  await press("Refund");
  expect(sent).toEqual([{ quantity: 12, amount: 120_00 }]);
});
