import {
  Form,
  FormDialog,
  MediaField,
  MediaPicker,
  Page,
  TextField,
  useForm,
  type Medium,
  type Upload,
} from "@repo/ui";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { press, settle, show, type } from "./show.tsx";

const picture = (id: string): Medium => ({ id, name: id, url: `/${id}`, kind: "image" });

function choose(...names: string[]) {
  const input = document.querySelector("input[type=file]");
  if (!input) throw new Error("There is nowhere to put a file.");
  const files = names.map((name) => new File(["x"], name, { type: "image/png" }));
  fireEvent.change(input, { target: { files } });
}

function editLogo(upload: Upload) {
  const saved: (string | null)[] = [];
  function Logo() {
    const form = useForm<{ logo: readonly Medium[] }>({
      saved: { logo: [picture("original.png")] },
      save: async ({ logo }) => {
        saved.push(logo[0]?.id ?? null);
      },
    });
    return (
      <Page title="Emails">
        <Form form={form}>
          <MediaField
            label="Logo"
            {...form.field("logo")}
            upload={upload}
            library={async () => ({ items: [picture("library.png")], hasMore: false })}
          />
        </Form>
      </Page>
    );
  }
  show(<Logo />);
  return saved;
}

test("the most recent logo is saved even if the first upload finishes last", async () => {
  const first = Promise.withResolvers<Medium>();
  const second = Promise.withResolvers<Medium>();
  const saved = editLogo(({ name }) => (name === "first.png" ? first.promise : second.promise));
  choose("first.png");
  expect(screen.getByRole("progressbar", { name: "Uploading first.png" })).toBeTruthy();
  choose("second.png");
  await act(async () => second.resolve(picture("second.png")));
  expect(screen.getByText("second.png")).toBeTruthy();
  expect(screen.queryByRole("progressbar", { name: "Uploading second.png" })).toBeNull();

  await act(async () => first.resolve(picture("first.png")));
  await press("Save");
  expect(saved).toEqual(["second.png"]);
});

test("removing the logo clears the field even if a replacement arrives later", async () => {
  const upload = Promise.withResolvers<Medium>();
  const saved = editLogo(() => upload.promise);
  choose("replacement.png");
  await press("Remove original.png");
  await act(async () => upload.resolve(picture("replacement.png")));
  await press("Save");
  expect(saved).toEqual([null]);
});

test("Enter in another section waits for the logo to finish uploading", async () => {
  const upload = Promise.withResolvers<Medium>();
  const saved: string[] = [];
  function Emails() {
    const title = useForm({
      saved: { name: "School" },
      save: async ({ name }) => {
        saved.push(name);
      },
    });
    const logo = useForm<{ files: readonly Medium[] }>({
      saved: { files: [] },
      save: async ({ files }) => {
        saved.push(...files.map(({ id }) => id));
      },
    });
    return (
      <Page title="Emails">
        <Form form={title}>
          <TextField label="Name" {...title.field("name")} />
        </Form>
        <Form form={logo}>
          <MediaField label="Logo" {...logo.field("files")} upload={() => upload.promise} />
        </Form>
      </Page>
    );
  }

  show(<Emails />);
  choose("logo.png");
  await type("Name", "Music school");
  const input = screen.getByLabelText<HTMLInputElement>("Name");
  await act(async () => input.form?.requestSubmit());
  expect(saved).toEqual([]);

  await act(async () => upload.resolve(picture("logo.png")));
  await press("Save");
  expect(saved.toSorted()).toEqual(["Music school", "logo.png"]);
});

test("discarding a logo change also discards the unfinished replacement", async () => {
  const upload = Promise.withResolvers<Medium>();
  editLogo(() => upload.promise);
  await press("Remove original.png");
  choose("replacement.png");
  await press("Discard");
  await act(async () => upload.resolve(picture("replacement.png")));

  expect(screen.getByText("original.png")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("choosing a library logo supersedes an unfinished upload", async () => {
  const upload = Promise.withResolvers<Medium>();
  const saved = editLogo(() => upload.promise);
  choose("replacement.png");
  await press("Choose from the library");
  fireEvent.click(screen.getByRole("option", { name: "library.png" }));
  await press("Use this file");
  await act(async () => upload.resolve(picture("replacement.png")));
  await press("Save");
  expect(saved).toEqual(["library.png"]);
});

test("a library search retry keeps the previously chosen file", async () => {
  let isDown = false;
  const picked: string[] = [];
  show(
    <MediaPicker
      isOpen
      onOpenChange={() => {}}
      room={1}
      onPick={(media) => picked.push(...media.map(({ id }) => id))}
      search={async (text) => {
        if (isDown) throw new Error("No connection");
        return { items: [picture(text ? "crane.png" : "quay.png")], hasMore: false };
      }}
    />,
  );
  fireEvent.click(await screen.findByRole("option", { name: "quay.png" }));
  isDown = true;
  fireEvent.input(screen.getByRole("searchbox"), { target: { value: "crane" } });
  expect(await screen.findByText("No connection")).toBeTruthy();
  expect(screen.queryByRole("option", { name: "quay.png" })).toBeNull();

  isDown = false;
  await press("Try again");
  expect(await screen.findByRole("option", { name: "crane.png" })).toBeTruthy();
  await press("Use this file");
  expect(picked).toEqual(["quay.png"]);
});

test("a failed library page focuses Retry and appends to earlier results on recovery", async () => {
  let isDown = false;
  const picked: string[] = [];
  show(
    <MediaPicker
      isOpen
      onOpenChange={() => {}}
      room={1}
      onPick={(media) => picked.push(...media.map(({ id }) => id))}
      search={async (_, { page }) => {
        if (isDown) throw new Error("No connection");
        return { items: [picture(`page-${page}.png`)], hasMore: page < 2 };
      }}
    />,
  );
  fireEvent.click(await screen.findByRole("option", { name: "page-0.png" }));
  await press("Show more");
  await screen.findByRole("option", { name: "page-1.png" });
  screen.getByRole("button", { name: "Show more" }).focus();
  isDown = true;
  await press("Show more");
  expect(await screen.findByText("No connection")).toBeTruthy();
  const names = () => screen.getAllByRole("option").map(({ textContent }) => textContent);
  expect(names()).toEqual(["page-0.png", "page-1.png"]);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" }));

  isDown = false;
  await press("Try again");
  await screen.findByRole("option", { name: "page-2.png" });
  expect(names()).toEqual(["page-0.png", "page-1.png", "page-2.png"]);
  await press("Use this file");
  expect(picked).toEqual(["page-0.png"]);
});

test("retrying a failed logo upload keeps the original until the replacement is ready", async () => {
  const replacement = Promise.withResolvers<Medium>();
  let offline = true;
  const saved = editLogo(async () => {
    if (offline) throw new Error("Connection lost");
    return replacement.promise;
  });
  choose("new.png");
  await screen.findByText("Connection lost");
  expect(screen.getByText("original.png")).toBeTruthy();
  offline = false;
  await press("Try again");
  expect(screen.getByRole("progressbar", { name: "Uploading new.png" })).toBeTruthy();
  await act(async () => replacement.resolve(picture("new.png")));
  await press("Save");
  expect(saved).toEqual(["new.png"]);
});

function openGallery(upload: Upload) {
  const saved: string[] = [];
  function Gallery() {
    const form = useForm<{ pictures: readonly Medium[] }>({
      saved: { pictures: [picture("tea.png"), picture("cup.png")] },
      save: async ({ pictures }) => {
        saved.push(...pictures.map(({ id }) => id));
      },
    });
    return (
      <Page title="Product">
        <Form form={form}>
          <MediaField label="Pictures" max={4} {...form.field("pictures")} upload={upload} />
        </Form>
      </Page>
    );
  }
  show(<Gallery />);
  return saved;
}

test("uploads completed together save both pictures alongside the originals", async () => {
  const first = Promise.withResolvers<Medium>();
  const second = Promise.withResolvers<Medium>();
  const saved = openGallery(({ name }) => (name === "pot.png" ? first.promise : second.promise));
  choose("pot.png", "tray.png");
  await act(async () => {
    second.resolve(picture("tray.png"));
    first.resolve(picture("pot.png"));
  });
  await press("Save");
  expect(saved.toSorted()).toEqual(["cup.png", "pot.png", "tea.png", "tray.png"]);
});

test("a full gallery identifies the excess file and saves everything that fits", async () => {
  const saved = openGallery(async ({ name }) => picture(name));
  choose("pot.png", "tray.png", "spoon.png");
  await screen.findByText(/spoon\.png.*4/u);
  await settle();
  await press("Save");
  expect(saved.toSorted()).toEqual(["cup.png", "pot.png", "tea.png", "tray.png"]);
});

test("a replacement dialog cannot submit until the file finishes uploading", async () => {
  const sent: string[] = [];
  const upload = Promise.withResolvers<Medium>();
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
        <MediaField label="File" {...form.field("files")} upload={() => upload.promise} />
      </FormDialog>
    );
  }
  show(<Replace />);
  choose("tent.png");
  await settle();

  const button = screen.getByRole("button", { name: "Replace it" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  await press("Replace it");
  expect(screen.queryByText("This is needed.")).toBeNull();

  expect(sent).toEqual([]);
  await act(async () => upload.resolve(picture("tent.png")));
  await press("Replace it");
  expect(sent).toEqual(["tent.png"]);
});

test("refreshing a private logo URL preserves an accepted edit until the page reloads", async () => {
  function Branding({ url }: { url: string }) {
    const logo = { ...picture("crest.png"), url };
    const form = useForm<{ name: string; logo: readonly Medium[] }>({
      saved: { name: "School", logo: [logo] },
      save: async () => {},
    });
    return (
      <Page title="School">
        <Form form={form}>
          <TextField label="Name" {...form.field("name")} />
          <MediaField label="Logo" {...form.field("logo")} upload={async () => logo} />
        </Form>
      </Page>
    );
  }
  const { rerender } = show(<Branding url="/crest.png?expires=600" />);
  await type("Name", "Music school");
  await press("Save");
  rerender(<Branding url="/crest.png?expires=900" />);
  expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Music school");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});
