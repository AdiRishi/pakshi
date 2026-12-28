import { EditorPage, TextField, useEditorView } from "@repo/ui";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";

import { press, show } from "./show.tsx";

function Story() {
  const view = useEditorView({ startsBeside: true });
  const [title, setTitle] = useState("Harbour");
  return (
    <EditorPage title="Story" view={view} preview={<iframe title="The page" />}>
      <TextField label="Title" value={title} onChange={setTitle} />
    </EditorPage>
  );
}

test("switching between Write and Preview preserves the draft, focus and preview session", async () => {
  show(<Story />);
  expect(screen.queryByTitle("The page")).toBeNull();
  const field = screen.getByLabelText("Title");
  field.focus();
  fireEvent.input(field, { target: { value: "North harbour" } });

  await press("Preview");
  const page = screen.getByTitle<HTMLIFrameElement>("The page");
  if (!page.contentDocument) throw new Error("Preview did not load");
  page.contentDocument.title = "Second chapter";
  field.blur();
  await press("Write");
  expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("North harbour");

  await press("Preview");
  expect(screen.getByTitle<HTMLIFrameElement>("The page").contentDocument?.title).toBe(
    "Second chapter",
  );
});
