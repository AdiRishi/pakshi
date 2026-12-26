import type { FieldDefinition, Fields } from "@repo/definition";
import type { RichTextNode, StoredRichText, Value, ValueObject } from "@repo/module/site";

type RichTextDefinition = Extract<FieldDefinition, { kind: "richText" }>;
/** A block as a test writes it, with its values beside its type. */
type WrittenBlock = ValueObject & { readonly type: string; readonly id?: string };

/** Turns the paragraphs and blocks that a test writes into formatted text, as Studio would make it. */
export const formatTexts = (fields: Fields, values: ValueObject): ValueObject =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      const field = fields[name];
      return [name, field ? formatValue(field, value) : value];
    }),
  );

function formatValue(field: FieldDefinition, value: Value): Value {
  switch (field.kind) {
    case "richText":
      return isWritten(value) ? formatText(field, [value].flat()) : value;
    case "group":
      // SAFETY: `New` lets a test write only an object here.
      return value ? formatTexts(field.fields, value as ValueObject) : value;
    case "list":
      return itemsOf(value).map((item) => formatTexts(field.fields, item));
    case "blocks":
      return itemsOf(value).map((item) => formatTexts(field.types[item.type] ?? {}, item));
    default:
      return value;
  }
}

const isWritten = (value: Value): value is string | readonly (string | WrittenBlock)[] =>
  Object(value) instanceof String || Array.isArray(value);

// SAFETY: `New` lets a test write only a list of items here, and those of `blocks` have a type.
const itemsOf = (value: Value) => (value ?? []) as readonly WrittenBlock[];

function formatText(
  { blocks = {} }: RichTextDefinition,
  parts: readonly (string | WrittenBlock)[],
): StoredRichText {
  const content = parts.flatMap((part): readonly RichTextNode[] => {
    if (!(part instanceof Object)) return paragraphsIn(part);
    const { type, id, ...values } = part;
    return [
      {
        type: "block",
        attrs: {
          id: id ?? crypto.randomUUID(),
          block: type,
          values: formatTexts(blocks[type] ?? {}, values),
        },
      },
    ];
  });
  // The Runtime reads the plain words out of the document itself.
  return { type: "rich-text", plain: "", document: { type: "doc", content } };
}

const paragraphsIn = (text: string): readonly RichTextNode[] =>
  text
    .split(/\n{2,}/u)
    .filter(Boolean)
    .map((words) => ({ type: "paragraph", content: [{ type: "text", text: words }] }));
