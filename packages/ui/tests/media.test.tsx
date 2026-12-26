import { FormDialog, MediaField, useForm, type Medium } from "@repo/ui";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";

import { press, settle, show } from "./show.tsx";

const picture = (id: string): Medium => ({ id, name: id, url: `/${id}`, kind: "image" });

/** Gives a field that already has two pictures and takes four, and what ends each upload. */
function open() {
  const values: (readonly Medium[])[] = [];
  const done = new Map<string, () => void>();
  function Pictures() {
    const [value, setValue] = useState<readonly Medium[]>([picture("a"), picture("b")]);
    values.push(value);
    return (
      <MediaField
        label="Pictures"
        max={4}
        value={value}
        onChange={setValue}
        upload={({ name }) =>
          new Promise((resolve) => done.set(name, () => resolve(picture(name))))
        }
      />
    );
  }
  show(<Pictures />);
  const input = document.querySelector("input[type=file]");
  if (!input) throw new Error("There is nowhere to put a file.");
  return {
    ids: () => values.at(-1)?.map(({ id }) => id),
    finish: (...names: string[]) => {
      for (const name of names) done.get(name)?.();
    },
    drop: async (...names: string[]) => {
      const files = names.map((name) => new File(["x"], name, { type: "image/png" }));
      fireEvent.change(input, { target: { files } });
      await settle();
    },
  };
}

test("two uploads that end at the same moment are both kept", async () => {
  const { drop, finish, ids } = open();
  await drop("c", "d");
  finish("d", "c");
  await settle();
  expect(ids()).toEqual(["a", "b", "d", "c"]);
});

test("a picture too many is refused, and no other one goes for it", async () => {
  const { drop, finish, ids } = open();
  await drop("c", "d", "e");
  finish("c", "d");
  await settle();
  expect(ids()).toEqual(["a", "b", "c", "d"]);
  expect(screen.getByText("e is one too many. Up to 4 fit here.")).toBeTruthy();
});

test("a form waits for a file that is on its way, and says so on its button", async () => {
  const sent: string[] = [];
  let finish = () => {};
  function Replace() {
    const form = useForm<{ files: readonly Medium[] }>({
      saved: { files: [] },
      required: ["files"],
      save: async ({ files }) => {
        sent.push(...files.map(({ id }) => id));
      },
    });
    return (
      <FormDialog
        isOpen
        onOpenChange={() => {}}
        form={form}
        title="Another file"
        submit="Replace it"
      >
        <MediaField
          label="File"
          {...form.field("files")}
          upload={({ name }) =>
            new Promise((resolve) => {
              finish = () => resolve(picture(name));
            })
          }
        />
      </FormDialog>
    );
  }
  show(<Replace />);
  const input = document.querySelector("input[type=file]");
  if (!input) throw new Error("There is nowhere to put a file.");
  fireEvent.change(input, { target: { files: [new File(["x"], "tent", { type: "image/png" })] } });
  await settle();

  const button = screen.getByRole("button", { name: "Replace it" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  await press("Replace it");
  expect(screen.queryByText("This is needed.")).toBeNull();

  finish();
  await settle();
  await press("Replace it");
  expect(sent).toEqual(["tent"]);
});
