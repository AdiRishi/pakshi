import { Popover } from "@base-ui/react/popover";
import { Toolbar } from "@base-ui/react/toolbar";
import { blockLabelOf } from "@repo/definition";
import { type Json } from "@repo/definition/wire";
import { mergeAttributes, Node } from "@tiptap/core";
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
  type Editor,
  type JSONContent,
  type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import clsx from "clsx";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Redo2,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { createContext, use, useEffect, useMemo, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { TextField } from "../components/field.tsx";
import { Menu, MenuItem, popupClass } from "../components/menu.tsx";
import { applyChange } from "./change.ts";
import { FieldList, useFrame, type EditProps } from "./edit.tsx";
import { useEditing, useProblem } from "./editing.ts";
import { changeImage, Picture } from "./files.tsx";
import { Group } from "./group.tsx";
import { completeAddress, isSafeAddress } from "./links.ts";
import { readImage, readObject, readRichText, readText, startingValues } from "./values.ts";

/** Parts that somebody has just inserted, by their ID. They go on writing in there. */
const fresh = new Set<string>();

type RichTextDefinition = EditProps<"richText">["field"];
/** The field, whose `blocks` are the site's own parts, and its path in the entry. */
const Text = createContext<{ field: RichTextDefinition; path: string }>({
  field: { kind: "richText" },
  path: "",
});

/** An outside element with controls of its own, which the text must leave alone. */
const part = (name: string, attributes: readonly string[], view: typeof PictureView) =>
  Node.create({
    name,
    group: "block",
    atom: true,
    draggable: true,
    addAttributes: () =>
      Object.fromEntries(
        attributes.map((attribute) => [
          attribute,
          {
            default: null,
            parseHTML: (element: HTMLElement) =>
              JSON.parse(element.getAttribute(`data-${attribute}`) ?? "null"),
            renderHTML: (values: Record<string, Json>) => ({
              [`data-${attribute}`]: JSON.stringify(values[attribute] ?? null),
            }),
          },
        ]),
      ),
    parseHTML: () => [{ tag: `div[data-part="${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => [
      "div",
      mergeAttributes(HTMLAttributes, { "data-part": name }),
    ],
    addNodeView: () => ReactNodeViewRenderer(view, { stopEvent: () => true }),
  });

/**
 * What the editor calls a `block` of the site. In its schema, "block" is already the name for
 * everything that isn't inside a line.
 */
const sitePart = "sitePart";

function renameNodes(value: Json, from: string, to: string): Json {
  if (Array.isArray(value)) return value.map((one) => renameNodes(one, from, to));
  const node = readObject(value);
  if (!node) return value;
  return {
    ...node,
    ...(node.type === from && { type: to }),
    ...(node.content !== undefined && { content: renameNodes(node.content, from, to) }),
  };
}

const extensions = [
  StarterKit.configure({
    code: false,
    codeBlock: false,
    strike: false,
    underline: false,
    trailingNode: { node: "paragraph" },
    heading: { levels: [2, 3] },
    link: {
      openOnClick: false,
      defaultProtocol: "https",
      isAllowedUri: isSafeAddress,
      HTMLAttributes: { target: null, rel: null },
    },
  }),
  part("image", ["image"], PictureView),
  part(sitePart, ["id", "block", "values"], BlockView),
];

/** TipTap checks the text against the schema itself, and shows an empty one if it doesn't fit. */
const contentOf = (document: Json): JSONContent =>
  readObject(renameNodes(document, "block", sitePart)) ?? {
    type: "doc",
    content: [{ type: "paragraph" }],
  };

export function RichTextField(props: EditProps<"richText">) {
  const frame = useFrame(props);
  const { field, path } = props;
  const text = useMemo(() => ({ field, path }), [field, path]);
  return (
    <Group {...frame}>
      {(labelId) => (
        <Text value={text}>
          <RichTextEditor {...props} labelId={labelId} isWrong={frame.error !== undefined} />
        </Text>
      )}
    </Group>
  );
}

interface EditorProps extends EditProps<"richText"> {
  labelId: string;
  isWrong: boolean;
}

function RichTextEditor({ field, value, onChange, labelId, isWrong }: EditorProps) {
  const { language, readOnly } = useEditing();
  const document = readRichText(value)?.document ?? null;
  const shown = useRef<Json>(document);
  const editor = useEditor({
    extensions,
    content: contentOf(document),
    editable: !readOnly,
    // The page's own styles cover this, and the Runtime's rules for pages refuse others.
    injectCSS: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": labelId,
        "aria-readonly": String(readOnly),
        "aria-invalid": String(isWrong),
        lang: language,
        dir: "auto",
        class: "rich-text min-h-40 px-4 py-3.5 text-base outline-none",
      },
    },
    onUpdate: ({ editor: current }) => {
      // SAFETY: TipTap builds this from the schema above, whose attributes are JSON.
      const next = renameNodes(current.getJSON() as Json, sitePart, "block");
      shown.current = next;
      onChange({
        $text: { document: next, plain: current.getText({ blockSeparator: "\n" }) },
      });
    },
  });

  // Another version, a colleague's text and an undo of a removal all replace it from outside.
  useEffect(() => {
    if (JSON.stringify(document) === JSON.stringify(shown.current)) return;
    shown.current = document;
    editor.commands.setContent(contentOf(document), { emitUpdate: false });
  }, [document, editor]);

  return (
    <div
      className={clsx(
        "bg-raised rounded-lg ring-inset transition-shadow",
        isWrong
          ? "ring-danger ring-2"
          : "ring-control has-[.rich-text:focus]:ring-accent ring-1 has-[.rich-text:focus]:ring-2",
      )}
    >
      {!readOnly && <Tools editor={editor} field={field} />}
      <EditorContent editor={editor} />
    </div>
  );
}

const toolLook =
  "text-muted-foreground hover:bg-wash hover:text-ink aria-pressed:bg-accent-wash aria-pressed:text-accent data-popup-open:bg-wash rounded-md transition-colors duration-150 data-disabled:opacity-40 [&_svg]:size-4.5";
const toolClass = `${toolLook} grid size-10 place-items-center lg:size-8`;

/** A press on a button leaves the cursor in the text. */
const keepWriting = (event: { preventDefault: () => void }) => event.preventDefault();

interface ToolProps {
  icon: LucideIcon;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

const Tool = ({ icon: Icon, label, pressed, disabled = false, onClick }: ToolProps) => (
  <Toolbar.Button
    aria-label={label}
    aria-pressed={pressed}
    title={label}
    disabled={disabled}
    onMouseDown={keepWriting}
    onClick={onClick}
    className={toolClass}
  >
    <Icon aria-hidden />
  </Toolbar.Button>
);

const Divider = () => <Toolbar.Separator className="bg-line mx-1 my-2 w-px" />;

function Tools({ editor, field }: { editor: Editor; field: RichTextDefinition }) {
  const parts = Object.keys(field.blocks ?? {});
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
  const insert = (type: string, attrs: Record<string, Json>) =>
    run().insertContent({ type, attrs }).run();

  return (
    <Toolbar.Root
      aria-label={t("text.tools")}
      className="border-line bg-raised sticky top-[var(--bar-height,0px)] z-10 m-0.5 mb-0 flex flex-wrap gap-0.5 rounded-t-[7px] border-b p-1"
    >
      <Tool
        icon={Bold}
        label={t("text.bold")}
        pressed={active.bold}
        onClick={() => run().toggleBold().run()}
      />
      <Tool
        icon={Italic}
        label={t("text.italic")}
        pressed={active.italic}
        onClick={() => run().toggleItalic().run()}
      />
      <LinkTool editor={editor} />
      <Divider />
      <Tool
        icon={Heading2}
        label={t("text.heading")}
        pressed={active.heading}
        onClick={() => run().toggleHeading({ level: 2 }).run()}
      />
      <Tool
        icon={Heading3}
        label={t("text.subheading")}
        pressed={active.subheading}
        onClick={() => run().toggleHeading({ level: 3 }).run()}
      />
      <Tool
        icon={List}
        label={t("text.bullets")}
        pressed={active.bullets}
        onClick={() => run().toggleBulletList().run()}
      />
      <Tool
        icon={ListOrdered}
        label={t("text.numbers")}
        pressed={active.numbers}
        onClick={() => run().toggleOrderedList().run()}
      />
      <Tool
        icon={Quote}
        label={t("text.quote")}
        pressed={active.quote}
        onClick={() => run().toggleBlockquote().run()}
      />
      <Tool icon={Minus} label={t("text.rule")} onClick={() => run().setHorizontalRule().run()} />
      <Divider />
      <Tool
        icon={ImagePlus}
        label={t("text.picture")}
        onClick={() => insert("image", { image: null })}
      />
      {parts.length > 0 && (
        <Menu
          finalFocus={false}
          trigger={
            <Toolbar.Button className={`${toolLook} flex h-10 items-center gap-1.5 px-2.5 lg:h-8`}>
              <Plus aria-hidden />
              {t("text.part")}
            </Toolbar.Button>
          }
        >
          {parts.map((name) => (
            <MenuItem
              key={name}
              onClick={() => {
                const id = crypto.randomUUID();
                fresh.add(id);
                editor.commands.insertContent({
                  type: sitePart,
                  attrs: { id, block: name, values: startingValues(field.blocks?.[name] ?? {}) },
                });
              }}
            >
              {blockLabelOf(field, name)}
            </MenuItem>
          ))}
        </Menu>
      )}
      <span className="flex-1" />
      <Tool
        icon={Undo2}
        label={t("common.undo")}
        disabled={!active.canUndo}
        onClick={() => run().undo().run()}
      />
      <Tool
        icon={Redo2}
        label={t("text.redo")}
        disabled={!active.canRedo}
        onClick={() => run().redo().run()}
      />
    </Toolbar.Root>
  );
}

function LinkTool({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [isWrong, setIsWrong] = useState(false);
  const isLink = useEditorState({
    editor,
    selector: ({ editor: current }) => current.isActive("link"),
  });

  function apply(event: SubmitEvent) {
    // The events of a popover still reach the page around it.
    event.preventDefault();
    event.stopPropagation();
    const href = completeAddress(text);
    if (!href) {
      setIsWrong(true);
      return;
    }
    if (editor.state.selection.empty && !isLink)
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: text.trim(),
          marks: [{ type: "link", attrs: { href } }],
        })
        .run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    setOpen(false);
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next, { reason }) => {
        if (next) {
          setText(readText(editor.getAttributes("link").href) ?? "");
          setIsWrong(false);
        }
        setOpen(next);
        if (reason === "escape-key") editor.commands.focus();
      }}
    >
      <Toolbar.Button
        render={<Popover.Trigger />}
        aria-label={t("text.link")}
        aria-pressed={isLink}
        title={t("text.link")}
        className={toolClass}
      >
        <Link2 aria-hidden />
      </Toolbar.Button>
      <Popover.Portal>
        <Popover.Positioner
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 outline-none"
        >
          <Popover.Popup
            aria-label={t("text.link")}
            // Applying a link focuses the text at once, and the popup must not take that back.
            finalFocus={false}
            className={`${popupClass} w-80 max-w-(--available-width) p-4`}
          >
            <form noValidate onSubmit={apply} className="grid gap-4">
              <TextField
                label={t("text.linkTo")}
                error={isWrong ? t("text.linkWrong") : undefined}
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="https://"
                value={text}
                onChange={({ target }) => {
                  setText(target.value);
                  setIsWrong(false);
                }}
              />
              <div className="flex justify-end gap-2">
                {isLink && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      editor.chain().focus().extendMarkRange("link").unsetLink().run();
                      setOpen(false);
                    }}
                  >
                    {t("text.unlink")}
                  </Button>
                )}
                <Button type="submit" variant="primary">
                  {t("text.setLink")}
                </Button>
              </div>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The box around a part, with a way to move and remove it for the mouse and the keyboard. */
function PartFrame({
  title,
  view,
  children,
}: {
  title: string;
  view: NodeViewProps;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const { editor, getPos, node, deleteNode } = view;

  function move(by: -1 | 1) {
    const at = getPos();
    if (at === undefined) return;
    const { doc, tr } = editor.state;
    const place = doc.resolve(at);
    const neighbour = by < 0 ? place.nodeBefore : doc.resolve(at + node.nodeSize).nodeAfter;
    if (!neighbour) return;
    const to = by < 0 ? at - neighbour.nodeSize : at + neighbour.nodeSize;
    editor.view.dispatch(tr.delete(at, at + node.nodeSize).insert(to, node));
  }

  return (
    <NodeViewWrapper
      contentEditable={false}
      className="bg-paper ring-line my-4 rounded-xl whitespace-normal ring-1"
    >
      <div className="flex items-center gap-1 pt-1 pr-1 pl-4">
        <p className="flex-1 font-medium">{title}</p>
        {!readOnly && (
          <>
            <IconButton label={t("text.up", { part: title })} onClick={() => move(-1)}>
              <ArrowUp aria-hidden />
            </IconButton>
            <IconButton label={t("text.down", { part: title })} onClick={() => move(1)}>
              <ArrowDown aria-hidden />
            </IconButton>
            <IconButton label={t("fields.takeOut", { item: title })} onClick={() => deleteNode()}>
              <Trash2 aria-hidden />
            </IconButton>
          </>
        )}
      </div>
      <div className="px-4 pt-2 pb-4">{children}</div>
    </NodeViewWrapper>
  );
}

/** From what the text has by then, because an upload in the same part can take minutes. */
function changeAttribute(
  { editor, getPos, node, updateAttributes }: NodeViewProps,
  name: string,
  change: (now: Json | undefined) => Json,
) {
  const at = getPos();
  const now = (at === undefined ? undefined : editor.state.doc.nodeAt(at)) ?? node;
  updateAttributes({ [name]: change(now.attrs[name]) });
}

/** Where the Runtime says that this part is, such as "body.2": it counts them from the start. */
function usePartPath({ editor, getPos }: NodeViewProps) {
  const { path } = use(Text);
  let count = 1;
  editor.state.doc.nodesBetween(0, getPos() ?? 0, ({ type }) => {
    if (type.name === "image" || type.name === sitePart) count += 1;
  });
  return `${path}.${count}`;
}

function PictureView(view: NodeViewProps) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const error = useProblem(usePartPath(view));
  return (
    <PartFrame title={t("fields.picture")} view={view}>
      <div {...(error !== undefined && { "data-invalid": true, tabIndex: -1 })}>
        <Picture
          image={readImage(view.node.attrs.image)}
          readOnly={readOnly}
          onChange={(change) => changeAttribute(view, "image", changeImage(change))}
        />
        {error !== undefined && <p className="text-danger mt-1.5 text-sm">{error}</p>}
      </div>
    </PartFrame>
  );
}

function BlockView(view: NodeViewProps) {
  const { field } = use(Text);
  const path = usePartPath(view);
  const name = readText(view.node.attrs.block) ?? "";
  const id = readText(view.node.attrs.id) ?? "";
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (fresh.delete(id))
      frame.current?.querySelector<HTMLElement>("input, textarea, select, button")?.focus();
  }, [id]);
  const values = readObject(view.node.attrs.values) ?? {};
  return (
    <PartFrame title={blockLabelOf(field, name)} view={view}>
      <div ref={frame}>
        <FieldList
          fields={field.blocks?.[name] ?? {}}
          values={values}
          prefix={`${path}.`}
          onChange={(field, change) =>
            changeAttribute(view, "values", (now) => {
              const current = readObject(now) ?? {};
              return { ...current, [field]: applyChange(change, current[field]) };
            })
          }
        />
      </div>
    </PartFrame>
  );
}
