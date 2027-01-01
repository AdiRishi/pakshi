import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../src/api.ts";
import { member, renderStudio, site, type StaffRequest } from "./studio.tsx";

const notice: Answer<"email.open_draft"> = {
  id: "notice",
  revision: "first",
  updatedAt: 1700000000000,
  createdBy: "kim",
  updatedBy: "kim",
  document: {
    subject: "Saturday rehearsal",
    language: "en-GB",
    parts: [{ text: "Meet in Hall B." }],
  },
};
type Operation =
  | "email.save_draft"
  | "email.drafts"
  | "email.open_draft"
  | "email.preview_draft"
  | "email.preview_audience"
  | "email.send_draft"
  | "email.test_draft"
  | "email.discard_draft";
type StudioOperation =
  | Operation
  | "staff.me"
  | "studio.open"
  | "email.logo"
  | "email.list"
  | "email.standing";
const ok = (value: Answer<StudioOperation> | null) => Response.json({ ok: value });
const refused = (code: string, message: string) => Response.json({ refused: { code, message } });
const changed = () => refused("condition", "This draft changed.");
const rendered = { subject: "Saturday rehearsal", html: "<p>Hall B</p>", text: "Meet in Hall B." };
const audiences = [
  { name: "choir", label: "Choir", input: { room: { kind: "text", label: "Room" } } },
  { name: "guests", label: "Guests", input: {} },
] satisfies Answer<"studio.open">["audiences"];
const editor = { ...member, permissions: ["settings.edit"] } satisfies Answer<"staff.me">;

function open(
  path: string,
  answer: (request: StaffRequest<Operation>) => Response | Promise<Response>,
  staff: Answer<"staff.me"> = editor,
  from: string | null = "shop@example.test",
) {
  renderStudio<StudioOperation>(path, (request) => {
    switch (request.call) {
      case "staff.me":
        return ok(staff);
      case "studio.open":
        return ok({ ...site, audiences });
      case "email.logo":
        return ok(null);
      case "email.list":
        return ok([]);
      case "email.standing":
        return ok({ state: "pretend", from, why: null, lastSentAt: null });
      default:
        return answer(request);
    }
  });
}

const button = (name: string) => screen.getByRole("button", { name });
const enter = (name: string, value: string) =>
  fireEvent.input(screen.getByRole("textbox", { name }), { target: { value } });
const disabled = (name: string) => button(name).matches(":disabled, [aria-disabled=true]");

it("lets staff start an unfinished notice from Emails and reopen it for a colleague", async () => {
  let saved: Question<"email.save_draft"> | undefined;
  open("emails", ({ call, input }) => {
    if (call === "email.save_draft") {
      saved = input;
      return ok({ id: "notice", revision: "first" });
    }
    if (call === "email.open_draft" && input.id === "notice" && saved)
      return ok({ ...notice, document: saved.document });
    return Response.error();
  });
  fireEvent.click(await screen.findByRole("link", { name: "Compose" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add heading" }));
  enter("Heading", "Hall B");
  fireEvent.click(button("Save draft"));
  await screen.findByRole("heading", { name: "Email draft" });
  await screen.findByDisplayValue("Hall B");
  expect(saved).toEqual({
    expected: null,
    document: { subject: "", language: "en-GB", parts: [{ heading: "Hall B" }] },
  });
});

it("previews unsaved words but tests only a successfully previewed saved revision", async () => {
  const sent: Question<"email.test_draft">[] = [];
  const preview = Promise.withResolvers<Response>();
  open("emails/drafts/notice", ({ call, input }) => {
    if (call === "email.open_draft") return ok(notice);
    if (call === "email.preview_draft") {
      if (input.subject === "Saturday rehearsal") return preview.promise;
      return ok({ subject: input.subject, html: "<p>Hall B</p>", text: "Meet in Hall B." });
    }
    if (call === "email.save_draft" && input.expected?.revision === "first")
      return ok({ id: "notice", revision: "second" });
    if (call === "email.test_draft") {
      sent.push(input);
      return ok(null);
    }
    return Response.error();
  });
  await screen.findByDisplayValue("Saturday rehearsal");
  expect(disabled("Send a test")).toBe(true);
  expect(screen.queryByRole("combobox", { name: "Audience" })).toBeNull();
  preview.resolve(ok(rendered));
  await screen.findByText("Saturday rehearsal");
  expect(disabled("Send a test")).toBe(false);
  enter("Subject", "Sunday rehearsal");
  expect(disabled("Send a test")).toBe(true);
  expect(screen.queryByText("Saturday rehearsal")).toBeNull();
  await screen.findByText("Sunday rehearsal");
  expect(disabled("Send a test")).toBe(true);
  expect(screen.queryByRole("combobox", { name: "Audience" })).toBeNull();
  fireEvent.click(button("Save draft"));
  await waitFor(() => expect(disabled("Send a test")).toBe(false));
  fireEvent.click(button("Send a test"));
  await screen.findByText("Test queued for the test inbox.");
  expect(sent).toEqual([{ id: "notice", revision: "second" }]);
});

it("keeps local wording after a stale save and lets the writer save it separately", async () => {
  let copy: Question<"email.save_draft"> | undefined;
  open("emails/drafts/notice", ({ call, input }) => {
    if (call === "email.open_draft")
      return ok({ ...notice, document: copy?.document ?? notice.document });
    if (call === "email.save_draft") {
      if (input.expected) return changed();
      copy = input;
      return ok({ id: "copy", revision: "other" });
    }
    return refused("invalid", "Unfinished");
  });
  await screen.findByDisplayValue("Meet in Hall B.");
  enter("Paragraph", "Use the east door.");
  fireEvent.click(button("Save draft"));
  const makeCopy = await screen.findByRole("button", { name: "Save as a new draft" });
  expect(screen.getByDisplayValue("Use the east door.")).toBeTruthy();
  expect(disabled("Discard draft")).toBe(true);
  fireEvent.click(makeCopy);
  await screen.findByText("Draft saved");
  expect(copy?.document.parts).toEqual([{ text: "Use the east door." }]);
});

it("keeps an unavailable picture in place until the writer removes it", async () => {
  let saved: Question<"email.save_draft"> | undefined;
  open("emails/drafts/notice", ({ call, input }) => {
    if (call === "email.open_draft")
      return ok({
        ...notice,
        document: { ...notice.document, parts: [{ picture: null }, ...notice.document.parts] },
      });
    if (call === "email.save_draft") {
      saved = input;
      return ok({ id: "notice", revision: "second" });
    }
    return refused("invalid", "Unfinished");
  });
  await screen.findByDisplayValue("Meet in Hall B.");
  enter("Subject", "Another room");
  expect(disabled("Save draft")).toBe(true);
  expect(screen.queryByRole("button", { name: "Add picture" })).toBeNull();
  fireEvent.click(button("Remove: Picture 1"));
  fireEvent.click(button("Save draft"));
  await screen.findByText("Draft saved");
  expect(saved).toEqual({
    expected: { id: "notice", revision: "first" },
    document: { ...notice.document, subject: "Another room" },
  });
});

it("keeps work guarded after a lost create response and offers a separate tab to check drafts", async () => {
  open("emails/drafts/new", () => Response.error());
  await screen.findByRole("textbox", { name: "Subject" });
  enter("Subject", "Saturday rehearsal");
  fireEvent.click(button("Save draft"));
  await screen.findByText(/Check Drafts in a new tab before saving/u);
  const links = screen.getAllByRole("link", { name: "Drafts" });
  expect(links.some((link) => link.getAttribute("target") === "_blank")).toBe(true);
  fireEvent.click(screen.getByRole("link", { name: "Delivery history" }));
  fireEvent.click(await screen.findByRole("button", { name: "Stay here" }));
  expect(screen.getByDisplayValue("Saturday rehearsal")).toBeTruthy();
});

it("checks the opened revision on discard and can reload a colleague's changes", async () => {
  let newer = false;
  open("emails/drafts/notice", ({ call, input }) => {
    if (call === "email.open_draft")
      return ok(
        newer
          ? {
              ...notice,
              revision: "second",
              document: { ...notice.document, subject: "Changed by Kim" },
            }
          : notice,
      );
    if (call === "email.discard_draft" && input.id === "notice" && input.revision === "first") {
      newer = true;
      return changed();
    }
    return refused("invalid", "Unfinished");
  });
  fireEvent.click(await screen.findByRole("button", { name: "Discard draft" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Discard draft" }));
  fireEvent.click(await screen.findByRole("button", { name: "Reload draft" }));
  await screen.findByDisplayValue("Changed by Kim");
  expect(disabled("Save draft")).toBe(true);
});

it("allows reading a shared notice in role preview without saving, discarding or testing", async () => {
  open(
    "emails/drafts/notice",
    ({ call }) => (call === "email.open_draft" ? ok(notice) : ok(rendered)),
    { ...editor, isLooking: true },
  );
  await screen.findByText("Saturday rehearsal");
  expect(disabled("Send a test")).toBe(true);
  expect(screen.queryByRole("button", { name: "Discard draft" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Audience" })).toBeNull();
  enter("Subject", "Edited");
  expect(disabled("Save draft")).toBe(true);
});

it("requires settings access even for a direct link to a draft", async () => {
  open("emails/drafts/notice", () => ok(notice), member);
  await screen.findByText("This page isn't here");
  expect(screen.queryByDisplayValue("Saturday rehearsal")).toBeNull();
});

it("does not queue another test when switching views after a lost response", async () => {
  const queued: Question<"email.test_draft">[] = [];
  open("emails/drafts/notice", ({ call, input }) => {
    if (call === "email.open_draft") return ok(notice);
    if (call === "email.preview_draft") return ok(rendered);
    if (call === "email.test_draft") {
      queued.push(input);
      return Response.error();
    }
    return Response.error();
  });
  await screen.findByText("Saturday rehearsal");
  fireEvent.click(button("Send a test"));
  await screen.findByText(/Check delivery history before sending another/u);
  fireEvent.click(screen.getByRole("radio", { name: "Text" }));
  await within(screen.getByRole("region", { name: "Preview" })).findByText("Meet in Hall B.");
  expect(queued).toEqual([{ id: "notice", revision: "first" }]);
});

it("explains why a preview cannot be sent without a site sender", async () => {
  open(
    "emails/drafts/notice",
    ({ call }) => (call === "email.open_draft" ? ok(notice) : ok(rendered)),
    editor,
    null,
  );
  await screen.findByText("Saturday rehearsal");
  expect(screen.getByText(/needs a sender address/u)).toBeTruthy();
  expect(disabled("Send a test")).toBe(true);
});

const counts = { eligible: 2, duplicate: 3, invalid: 1, missing: 4, excluded: 5 };
const review = { counts, comparison: "reviewed" };
const request = { id: "notice", revision: "first", audience: "choir", input: { room: "Hall B" } };
async function choose(name: string) {
  fireEvent.click(await screen.findByRole("combobox", { name: "Audience" }));
  fireEvent.click(await screen.findByRole("option", { name }));
}
async function previewChoir() {
  await choose("Choir");
  enter("Room", "Hall B");
  fireEvent.click(button("Preview audience"));
  await screen.findByText("2 eligible recipients");
}
async function confirm(label = "Send to audience") {
  fireEvent.click(button(label));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: label }));
}

it("reviews exclusions and sends only after staff confirm the saved message and audience", async () => {
  let sent: Question<"email.send_draft"> | undefined;
  open("emails/drafts/notice", ({ call, input }) => {
    if (call === "email.open_draft") return ok(notice);
    if (call === "email.preview_draft") return ok(rendered);
    if (call === "email.preview_audience" && input.input["room"] === "Hall B") return ok(review);
    if (call === "email.send_draft") {
      sent = input;
      return ok({ communication: "one" });
    }
    return Response.error();
  });
  await previewChoir();
  for (const reason of ["Duplicates", "Missing addresses", "Invalid addresses", "Excluded"])
    expect(screen.getByText(reason)).toBeTruthy();
  expect(screen.queryByText("reviewed")).toBeNull();
  fireEvent.click(button("Send to audience"));
  const dialog = within(await screen.findByRole("alertdialog"));
  expect(dialog.getByText(/Saturday rehearsal.*Choir/u)).toBeTruthy();
  expect(sent).toBeUndefined();
  fireEvent.click(dialog.getByRole("button", { name: "Send to audience" }));
  await screen.findByText("Accepted for sending");
  expect(screen.getByRole("link", { name: "View this send" }).getAttribute("href")).toContain(
    "communication=one",
  );
  expect(sent).toEqual({ ...request, comparison: "reviewed" });
  expect(screen.queryByRole("button", { name: "Send to audience" })).toBeNull();
  expect(disabled("Send a test")).toBe(false);
});

it("invalidates a review when the input, audience or saved message changes", async () => {
  open("emails/drafts/notice", ({ call, input }) => {
    if (call === "email.open_draft") return ok(notice);
    if (call === "email.preview_draft") return ok(rendered);
    if (call === "email.preview_audience")
      return ok(
        input.audience === "guests"
          ? { comparison: "empty", counts: { ...counts, eligible: 0 } }
          : review,
      );
    return Response.error();
  });
  await previewChoir();
  enter("Room", "Hall C");
  expect(screen.queryByRole("button", { name: "Send to audience" })).toBeNull();
  fireEvent.click(button("Preview audience"));
  await screen.findByText("2 eligible recipients");
  await choose("Guests");
  expect(screen.queryByText("2 eligible recipients")).toBeNull();
  fireEvent.click(button("Preview audience"));
  await screen.findByText("No eligible recipients");
  expect(screen.queryByRole("button", { name: "Send to audience" })).toBeNull();
  await previewChoir();
  enter("Subject", "Sunday rehearsal");
  expect(screen.queryByRole("button", { name: "Send to audience" })).toBeNull();
  enter("Subject", "Saturday rehearsal");
  await screen.findByRole("combobox", { name: "Audience" });
  expect(screen.queryByRole("button", { name: "Send to audience" })).toBeNull();
});

it("requires a fresh review after a recipient change and clears the old warning", async () => {
  open("emails/drafts/notice", ({ call }) => {
    if (call === "email.open_draft") return ok(notice);
    if (call === "email.preview_draft") return ok(rendered);
    if (call === "email.preview_audience") return ok(review);
    if (call === "email.send_draft") return refused("condition", "Recipients changed.");
    return Response.error();
  });
  await previewChoir();
  await confirm();
  await screen.findByText("Recipients changed.");
  expect(screen.queryByRole("button", { name: "Send to audience" })).toBeNull();
  await previewChoir();
  expect(screen.queryByText("Recipients changed.")).toBeNull();
});

it.each(["accepted", "unavailable"])(
  "retries only the reviewed send after a lost response with receipt %s",
  async (receipt) => {
    const sent: Question<"email.send_draft">[] = [];
    open("emails/drafts/notice", ({ call, input }) => {
      if (call === "email.open_draft") return ok(notice);
      if (call === "email.preview_draft") return ok(rendered);
      if (call === "email.preview_audience")
        return ok({ counts, comparison: sent.length ? "another" : "reviewed" });
      if (call === "email.send_draft") {
        sent.push(input);
        if (sent.length === 1) return Response.error();
        return receipt === "accepted"
          ? ok({ communication: "one" })
          : refused("condition", "Review again.");
      }
      return Response.error();
    });
    await previewChoir();
    await confirm();
    await screen.findByText("Send unconfirmed");
    fireEvent.click(screen.getByRole("radio", { name: "Text" }));
    expect(screen.queryByRole("button", { name: "Preview audience" })).toBeNull();
    await confirm("Retry this send");
    await screen.findByText(
      receipt === "accepted" ? "Accepted for sending" : "Receipt unavailable",
    );
    expect(sent).toEqual([
      { ...request, comparison: "reviewed" },
      { ...request, comparison: "reviewed" },
    ]);
    expect(screen.queryByRole("combobox", { name: "Audience" })).toBeNull();
  },
);
