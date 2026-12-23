import { Popover } from "@base-ui/react/popover";
import { Toolbar } from "@base-ui/react/toolbar";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import clsx from "clsx";
import {
  Bold,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { TextField } from "../components/field.tsx";
import { completeHref, isSafeHref, RichText } from "./document.ts";
import type { InputOf } from "./inputs.ts";
import { useScope, type Amend } from "./scope.ts";

const extensions = [
  StarterKit.configure({
    code: false,
    codeBlock: false,
    strike: false,
    underline: false,
    trailingNode: false,
    heading: { levels: [2, 3] },
    link: {
      openOnClick: false,
      defaultProtocol: "https",
      isAllowedUri: isSafeHref,
      HTMLAttributes: { target: null, rel: null },
    },
  }),
];

const empty = { type: "doc", content: [{ type: "paragraph" }] };

interface RichTextFieldProps {
  labelId: string;
  invalid: boolean;
  input: InputOf<"richText">;
  onChange: (amend: Amend) => void;
}

export function RichTextField(props: RichTextFieldProps) {
  const { t } = useTranslation();
  const { readOnly } = useScope();
  const { input, onChange } = props;
  if (input.value.unreadable !== undefined) {
    return (
      <div className="bg-mist grid justify-items-start gap-3 rounded-lg p-4">
        <p className="text-pretty">{t("content.unreadable")}</p>
        {!readOnly && (
          <Button onClick={() => onChange(() => ({ ...input, value: {} }))}>
            {t("content.replaceUnreadable")}
          </Button>
        )}
      </div>
    );
  }
  return <RichTextEditor {...props} />;
}

function RichTextEditor({ labelId, invalid, input, onChange }: RichTextFieldProps) {
  const { locale, readOnly } = useScope();
  const { document } = input.value;
  const shown = useRef(document);
  const attributes = {
    role: "textbox",
    "aria-multiline": "true",
    "aria-labelledby": labelId,
    "aria-readonly": String(readOnly),
    "aria-invalid": String(invalid),
    lang: locale,
    dir: "auto",
    class: "rich-text min-h-28 px-3 py-2.5 text-base outline-none lg:text-sm",
  };
  const editor = useEditor({
    extensions,
    content: document ?? empty,
    editable: !readOnly,
    // The page's own styles cover this, and one source of styles is easier to keep consistent.
    injectCSS: false,
    editorProps: { attributes },
    onUpdate: ({ editor: current }) => {
      const next = RichText.parse(current.getJSON());
      shown.current = next;
      onChange(() => ({ ...input, value: { document: next } }));
    },
  });

  // Discarding edits, copying a translation and resolving a conflict all replace the text.
  useEffect(() => {
    if (document === shown.current) return;
    shown.current = document;
    editor.commands.setContent(document ?? empty, { emitUpdate: false });
  }, [document, editor]);

  return (
    <div
      className={clsx(
        "rounded-lg ring-inset transition-shadow",
        readOnly ? "bg-mist" : "bg-white",
        invalid
          ? "ring-danger ring-2"
          : "ring-control has-[.rich-text:focus]:ring-mint-ink ring-1 has-[.rich-text:focus]:ring-2",
      )}
    >
      {!readOnly && <FormatBar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}

function FormatBar({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      heading: current.isActive("heading", { level: 2 }),
      subheading: current.isActive("heading", { level: 3 }),
      bullets: current.isActive("bulletList"),
      numbers: current.isActive("orderedList"),
      quote: current.isActive("blockquote"),
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();

  return (
    <Toolbar.Root
      aria-label={t("content.format.label")}
      className="border-line flex flex-wrap gap-0.5 border-b p-1"
    >
      <Format
        icon={Bold}
        label={t("content.format.bold")}
        pressed={active.bold}
        onClick={() => run().toggleBold().run()}
      />
      <Format
        icon={Italic}
        label={t("content.format.italic")}
        pressed={active.italic}
        onClick={() => run().toggleItalic().run()}
      />
      <LinkButton editor={editor} />
      <Divider />
      <Format
        icon={Heading2}
        label={t("content.format.heading")}
        pressed={active.heading}
        onClick={() => run().toggleHeading({ level: 2 }).run()}
      />
      <Format
        icon={Heading3}
        label={t("content.format.subheading")}
        pressed={active.subheading}
        onClick={() => run().toggleHeading({ level: 3 }).run()}
      />
      <Format
        icon={List}
        label={t("content.format.bullets")}
        pressed={active.bullets}
        onClick={() => run().toggleBulletList().run()}
      />
      <Format
        icon={ListOrdered}
        label={t("content.format.numbers")}
        pressed={active.numbers}
        onClick={() => run().toggleOrderedList().run()}
      />
      <Format
        icon={Quote}
        label={t("content.format.quote")}
        pressed={active.quote}
        onClick={() => run().toggleBlockquote().run()}
      />
      <Format
        icon={Minus}
        label={t("content.format.rule")}
        onClick={() => run().setHorizontalRule().run()}
      />
      <Divider />
      <Format
        icon={Undo2}
        label={t("content.format.undo")}
        disabled={!active.canUndo}
        onClick={() => run().undo().run()}
      />
      <Format
        icon={Redo2}
        label={t("content.format.redo")}
        disabled={!active.canRedo}
        onClick={() => run().redo().run()}
      />
    </Toolbar.Root>
  );
}

const formatClass =
  "grid size-10 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-mist hover:text-ink aria-pressed:bg-mint-wash aria-pressed:text-mint-ink data-disabled:opacity-40 data-popup-open:bg-mist lg:size-8 [&_svg]:size-4";

interface FormatProps {
  icon: LucideIcon;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

function Format({ icon: Icon, label, pressed, disabled = false, onClick }: FormatProps) {
  return (
    <Toolbar.Button
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={formatClass}
    >
      <Icon aria-hidden />
    </Toolbar.Button>
  );
}

function Divider() {
  return <Toolbar.Separator className="bg-line mx-1 my-2 w-px" />;
}

function LinkButton({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => current.isActive("link"),
  });

  function start(next: boolean) {
    if (next) {
      const href: string | undefined = editor.getAttributes("link").href;
      setText(href ?? "");
      setWrong(false);
    }
    setOpen(next);
  }

  function apply(event: SubmitEvent) {
    // This form sits inside a popover, whose events still bubble to the page's own shortcuts.
    event.preventDefault();
    event.stopPropagation();
    const href = completeHref(text);
    if (!href) {
      setWrong(true);
      return;
    }
    const { empty: nothingSelected } = editor.state.selection;
    if (nothingSelected && !active) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: text.trim(),
          marks: [{ type: "link", attrs: { href } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setOpen(false);
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next, { reason }) => {
        start(next);
        if (reason === "escape-key") editor.commands.focus();
      }}
    >
      <Toolbar.Button
        render={<Popover.Trigger />}
        aria-label={t("content.format.link")}
        aria-pressed={active}
        title={t("content.format.link")}
        className={formatClass}
      >
        <Link2 aria-hidden />
      </Toolbar.Button>
      <Popover.Portal>
        <Popover.Positioner
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-40 outline-none"
        >
          <Popover.Popup
            aria-label={t("content.format.link")}
            // Applying a link focuses the text at once. Waiting for the popup to leave would take
            // the focus back from whatever the author moved to next.
            finalFocus={false}
            className="text-ink shadow-pop w-80 max-w-(--available-width) origin-(--transform-origin) rounded-xl bg-white p-4 transition duration-150 ease-out outline-none data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0"
          >
            <form noValidate onSubmit={apply} className="grid gap-4">
              <TextField
                label={t("content.format.address")}
                error={wrong ? t("content.format.addressWrong") : undefined}
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="https://"
                value={text}
                onChange={({ target }) => {
                  setText(target.value);
                  setWrong(false);
                }}
              />
              <div className="flex justify-end gap-2">
                {active && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      editor.chain().focus().extendMarkRange("link").unsetLink().run();
                      setOpen(false);
                    }}
                  >
                    {t("content.format.unlink")}
                  </Button>
                )}
                <Button type="submit" variant="primary">
                  {t("content.format.apply")}
                </Button>
              </div>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
