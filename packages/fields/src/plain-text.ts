interface Node {
  readonly type: string;
  readonly text?: string;
  readonly content?: readonly Node[];
}

function read({ type, text = "", content = [] }: Node): string {
  if (type === "hardBreak") return "\n";
  const holdsWords = type === "paragraph" || type === "heading";
  return text + content.map(read).join(holdsWords ? "" : "\n");
}

/** Reads the words of a rich text document, with each paragraph on a line of its own. */
export const richTextToPlain = (document: Node) => read(document).trim();
