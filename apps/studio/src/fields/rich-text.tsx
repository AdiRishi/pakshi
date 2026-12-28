import { blockLabelOf, insertableBlocks } from "@repo/definition";
import { isSafeLink, wordsIn, type Json } from "@repo/definition/wire";
import {
  ActionMenu,
  Button,
  FormDialog,
  GroupField,
  Tool,
  Tools,
  ToolSeparator,
  useForm,
} from "@repo/ui";
import { mergeAttributes, Node } from "@tiptap/core";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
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
  Table2,
  Trash2,
  Undo2,
} from "lucide-react";
import { createContext, use, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { pageOfValue } from "../content/find-pages.ts";
import { useWords } from "../i18n/words.ts";
import { applyChange } from "./change.ts";
import { useLeadsTo, type Titles } from "./describe.ts";
import { FieldList, useOwn, type EditProps } from "./edit.tsx";
import { useEditing, useProblem } from "./editing.ts";
import { changeImage, Picture, useLibraryIn } from "./files.tsx";
import { LinkChoice } from "./link.tsx";
import { withPlainCells } from "./pasted.ts";
import { readImage, readObject, readRichText, readText, startingValues } from "./values.ts";
import { words } from "./words.ts";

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
              attribute === "id"
                ? crypto.randomUUID()
                : JSON.parse(element.getAttribute(`data-${attribute}`) ?? "null"),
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
    addNodeView: () =>
      ReactNodeViewRenderer(view, { stopEvent: () => true, trackNodeViewPosition: true }),
  });

/** Cells only hold paragraphs, so that a table stays readable on a phone. */
const onlyParagraphs = "paragraph+";
const tableParts = [
  Table.extend({
    // Its own has a `style`, which the Runtime's rules for pages refuse.
    renderHTML: ({ HTMLAttributes }) => ["table", HTMLAttributes, ["tbody", 0]],
  }),
  TableRow,
  TableHeader.extend({ content: onlyParagraphs }),
  TableCell.extend({ content: onlyParagraphs }),
];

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
      isAllowedUri: isSafeLink,
      HTMLAttributes: { target: null, rel: null },
    },
  }),
  ...tableParts,
  part("image", ["image"], PictureView),
  part(sitePart, ["id", "block", "values"], BlockView),
];

/** TipTap checks the text against the schema itself, and shows an empty one if it doesn't fit. */
const contentOf = (document: Json): JSONContent =>
  readObject(renameNodes(document, "block", sitePart)) ?? {
    type: "doc",
    content: [{ type: "paragraph" }],
  };

type TextDocument = Editor["state"]["doc"];

/**
 * The text without its empty last line. The editor adds one below a list or a picture, so that
 * somebody can write there, and it isn't a change of theirs.
 */
function withoutEmptyEnd(document: TextDocument) {
  const { lastChild, childCount, content } = document;
  const isEmpty = lastChild?.type.name === "paragraph" && !lastChild.childCount;
  return isEmpty && childCount > 1
    ? document.copy(content.cut(0, content.size - lastChild.nodeSize))
    : document;
}

export function RichTextField(props: EditProps<"richText">) {
  const own = useOwn(props);
  const { field, path } = props;
  const text = useMemo(() => ({ field, path }), [field, path]);
  return (
    <GroupField {...own}>
      <Text value={text}>
        <RichTextEditor {...props} label={own.label} isWrong={own.error !== undefined} />
      </Text>
    </GroupField>
  );
}

interface EditorProps extends EditProps<"richText"> {
  label: string;
  isWrong: boolean;
}

function RichTextEditor({ field, value, onChange, label, isWrong }: EditorProps) {
  const { language } = useEditing();
  const document = readRichText(value)?.document ?? null;
  const shown = useRef<Json>(document);
  const editor = useEditor({
    extensions,
    content: contentOf(document),
    // The page's own styles cover this, and the Runtime's rules for pages refuse others.
    injectCSS: false,
    editorProps: {
      transformPastedHTML: withPlainCells,
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        "aria-invalid": String(isWrong),
        lang: language,
        dir: "auto",
        class: "rich-text min-h-32 px-3 py-2.5 outline-none",
      },
    },
    onUpdate: ({ editor: current, transaction }) => {
      const written = withoutEmptyEnd(current.state.doc);
      if (written.eq(withoutEmptyEnd(transaction.before))) return;
      // SAFETY: TipTap builds this from the schema above, whose attributes are JSON.
      const next = renameNodes(written.toJSON() as Json, sitePart, "block");
      shown.current = next;
      onChange({ $text: { document: next, plain: wordsIn(next) } });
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
        "rounded-ui border has-[.rich-text:focus]:outline-ring has-[.rich-text:focus]:-outline-offset-1 has-[.rich-text:focus]:outline-2",
        isWrong ? "border-destructive" : "border-control",
      )}
    >
      <TextTools editor={editor} field={field} />
      <EditorContent editor={editor} />
    </div>
  );
}

function TextTools({ editor, field }: { editor: Editor; field: RichTextDefinition }) {
  const { titles } = useEditing();
  const [picked, setPicked] = useState<Titles>([]);
  const parts = insertableBlocks(field);
  const text = useWords(words);
  const own = useWords(words);
  const [isLinking, setIsLinking] = useState(false);
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      link: current.isActive("link"),
      heading: current.isActive("heading", { level: 2 }),
      subheading: current.isActive("heading", { level: 3 }),
      bullets: current.isActive("bulletList"),
      numbers: current.isActive("orderedList"),
      quote: current.isActive("blockquote"),
      table: current.isActive("table"),
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();
  /** After what is selected, because nobody means to lose that. */
  const insert = (type: string, attrs: Record<string, Json>) =>
    editor.chain().setTextSelection(editor.state.selection.to).insertContent({ type, attrs }).run();

  return (
    <>
      <Tools label={text.tools.tools}>
        <Tool
          icon={<Bold aria-hidden />}
          label={text.tools.bold}
          isPressed={active.bold}
          onAction={() => run().toggleBold().run()}
        />
        <Tool
          icon={<Italic aria-hidden />}
          label={text.tools.italic}
          isPressed={active.italic}
          onAction={() => run().toggleItalic().run()}
        />
        <Tool
          icon={<Link2 aria-hidden />}
          label={text.tools.link}
          isPressed={active.link}
          onAction={() => setIsLinking(true)}
        />
        <ToolSeparator />
        <Tool
          icon={<Heading2 aria-hidden />}
          label={text.tools.heading}
          isPressed={active.heading}
          onAction={() => run().toggleHeading({ level: 2 }).run()}
        />
        <Tool
          icon={<Heading3 aria-hidden />}
          label={text.tools.subheading}
          isPressed={active.subheading}
          onAction={() => run().toggleHeading({ level: 3 }).run()}
        />
        <Tool
          icon={<List aria-hidden />}
          label={text.tools.bullets}
          isPressed={active.bullets}
          onAction={() => run().toggleBulletList().run()}
        />
        <Tool
          icon={<ListOrdered aria-hidden />}
          label={text.tools.numbers}
          isPressed={active.numbers}
          onAction={() => run().toggleOrderedList().run()}
        />
        <Tool
          icon={<Quote aria-hidden />}
          label={text.tools.quote}
          isPressed={active.quote}
          onAction={() => run().toggleBlockquote().run()}
        />
        <Tool
          icon={<Minus aria-hidden />}
          label={text.tools.rule}
          onAction={() => run().setHorizontalRule().run()}
        />
        <ToolSeparator />
        <Tool
          icon={<ImagePlus aria-hidden />}
          label={text.tools.picture}
          onAction={() => insert("image", { image: null })}
        />
        {active.table ? (
          <TableMenu editor={editor} />
        ) : (
          <Tool
            icon={<Table2 aria-hidden />}
            label={own.table}
            onAction={() => run().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}
          />
        )}
        {parts.length > 0 && (
          <ActionMenu
            variant="quiet"
            label={text.tools.part}
            groups={[
              parts.map((name) => ({
                label: blockLabelOf(field, name),
                onAction: () => {
                  const id = crypto.randomUUID();
                  fresh.add(id);
                  insert(sitePart, {
                    id,
                    block: name,
                    values: startingValues(field.blocks?.[name] ?? {}),
                  });
                },
              })),
            ]}
          >
            <Plus aria-hidden />
            <span>{text.tools.part}</span>
          </ActionMenu>
        )}
        <span className="flex-1" />
        <Tool
          icon={<Undo2 aria-hidden />}
          label={text.undo}
          isDisabled={!active.canUndo}
          onAction={() => run().undo().run()}
        />
        <Tool
          icon={<Redo2 aria-hidden />}
          label={text.tools.redo}
          isDisabled={!active.canRedo}
          onAction={() => run().redo().run()}
        />
      </Tools>
      {isLinking && (
        <LinkDialog
          editor={editor}
          titles={[...picked, ...titles]}
          onPick={(page) => setPicked((now) => [page, ...now])}
          isLink={active.link}
          onClose={() => setIsLinking(false)}
        />
      )}
    </>
  );
}

type TableStep =
  | "addRowAfter"
  | "addRowBefore"
  | "addColumnAfter"
  | "addColumnBefore"
  | "toggleHeaderRow"
  | "deleteRow"
  | "deleteColumn"
  | "deleteTable";

/** What somebody can do with the table in which they write. */
function TableMenu({ editor }: { editor: Editor }) {
  const text = useWords(words);
  const go = (step: TableStep) => () => {
    editor.chain().focus()[step]().run();
  };
  return (
    <ActionMenu
      variant="quiet"
      label={text.table}
      groups={[
        [
          { label: text.rowBelow, onAction: go("addRowAfter") },
          { label: text.rowAbove, onAction: go("addRowBefore") },
          { label: text.columnAfter, onAction: go("addColumnAfter") },
          { label: text.columnBefore, onAction: go("addColumnBefore") },
        ],
        [{ label: text.headingRow, onAction: go("toggleHeaderRow") }],
        [
          { label: text.removeRow, onAction: go("deleteRow") },
          { label: text.removeColumn, onAction: go("deleteColumn") },
          { label: text.removeTable, onAction: go("deleteTable") },
        ],
      ]}
    >
      <Table2 aria-hidden />
    </ActionMenu>
  );
}

interface LinkDialogProps {
  editor: Editor;
  /** The titles of pages that somebody picked for this text. */
  titles: Titles;
  onPick: (page: Titles[number]) => void;
  /** Whether the cursor is in a link, which then changes. */
  isLink: boolean;
  onClose: () => void;
}

function LinkDialog({ editor, titles, onPick, isLink, onClose }: LinkDialogProps) {
  const text = useWords(words);
  const leadsTo = useLeadsTo();
  const form = useForm({
    saved: { href: readText(editor.getAttributes("link").href) ?? "" },
    required: ["href"],
    check: ({ href }) => ({ href: isSafeLink(href) ? undefined : text.tools.linkWrong }),
    save: async ({ href }) => {
      if (editor.state.selection.empty && !isLink) {
        const marks = [{ type: "link", attrs: { href } }];
        editor.commands.insertContent({ type: "text", text: leadsTo(href, titles), marks });
      } else editor.chain().extendMarkRange("link").setLink({ href }).run();
      onClose();
    },
  });
  const { value, error, onChange } = form.field("href");
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.tools.link}
      submit={text.tools.setLink}
    >
      <LinkChoice
        link={value}
        titles={titles}
        error={error}
        isRequired
        onChange={(link, picked) => {
          if (picked) onPick({ ...pageOfValue(picked.value), title: picked.label });
          onChange(link);
        }}
      />
      {isLink && (
        <div>
          <Button
            label={text.tools.unlink}
            onAction={() => {
              editor.chain().extendMarkRange("link").unsetLink().run();
              onClose();
            }}
          />
        </div>
      )}
    </FormDialog>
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
  children: ReactNode;
}) {
  const text = useWords(words);
  const { removeOne } = useWords(words);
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
      className="border-border my-3 border whitespace-normal"
    >
      <div className="flex items-center gap-1 ps-3">
        <p className="flex-1 font-semibold">{title}</p>
        <Button
          variant="quiet"
          isIconOnly
          label={text.tools.up(title)}
          icon={<ArrowUp aria-hidden />}
          onAction={() => move(-1)}
        />
        <Button
          variant="quiet"
          isIconOnly
          label={text.tools.down(title)}
          icon={<ArrowDown aria-hidden />}
          onAction={() => move(1)}
        />
        <Button
          variant="quiet"
          isIconOnly
          label={removeOne(title)}
          icon={<Trash2 aria-hidden />}
          onAction={() => {
            deleteNode();
          }}
        />
      </div>
      <div className="px-3 pt-1 pb-3">{children}</div>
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
  const text = useWords(words);
  const { readOnly } = useEditing();
  const library = useLibraryIn(use(Text));
  const error = useProblem(usePartPath(view));
  return (
    <PartFrame title={text.picture} view={view}>
      <div {...(error !== undefined && { "data-invalid": true, tabIndex: -1 })}>
        <Picture
          image={readImage(view.node.attrs.image)}
          readOnly={readOnly}
          library={library}
          onChange={(change) => changeAttribute(view, "image", changeImage(change))}
        />
        {error !== undefined && <p className="text-destructive mt-1.5 text-xs">{error}</p>}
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
