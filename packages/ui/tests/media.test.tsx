import { MediaField, type Medium } from "@repo/ui";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";

import { settle, show } from "./show.tsx";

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
