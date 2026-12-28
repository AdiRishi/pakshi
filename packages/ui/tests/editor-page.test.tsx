import { EditorPage, TextField, useEditorView } from "@repo/ui";
import { screen } from "@testing-library/react";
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

test("in a narrow window, somebody looks at the page and goes on in the field they left", async () => {
  show(<Story />);
  expect(screen.queryByTitle("The page")).toBeNull();
  const field = screen.getByLabelText("Title");
  field.focus();

  await press("Preview");
  const page = screen.getByTitle("The page");
  field.blur();
  await press("Write");
  expect(document.activeElement).toBe(field);

  await press("Preview");
  expect(screen.getByTitle("The page")).toBe(page);
});
