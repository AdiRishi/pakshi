/** Something that is said or written in one go. `at` is the second in a recording, or `null`. */
export interface Line {
  readonly at: number | null;
  readonly text: string;
}

/** A sentence is too short to understand alone, and a page has too many thoughts to resemble one. */
const enough = 200;
const most = 500;

const endsSentence = /[.!?…।॥。！？؟]["'”’»)\]]*\s*$/u;
/** Each with the space after it, which Japanese and Chinese don't have. */
const parts = new RegExp(`(?:\\S.{0,${most - 2}}\\S(?=\\s|$)|\\S.{0,${most - 1}})\\s*`, "gsu");

function* piecesOf({ at, text: line }: Line, sentences: Intl.Segmenter) {
  const text = `${line} `;
  // A line of subtitles is short, and has its own second.
  const whole = at === null ? [...sentences.segment(text)].map(({ segment }) => segment) : [text];
  for (const sentence of whole)
    for (const [piece] of sentence.matchAll(parts)) yield { at, text: piece };
}

/** Cuts what a field says into passages of a few sentences, each with the second where it starts. */
export function cutIntoPassages(lines: readonly Line[], language: string): readonly Line[] {
  const sentences = new Intl.Segmenter(language, { granularity: "sentence" });
  const passages: Line[] = [];
  let open: Line | null = null;
  for (const line of lines)
    for (const piece of piecesOf(line, sentences)) {
      const longer: string = open ? open.text + piece.text : piece.text;
      const isFull = open && open.text.trimEnd().length >= enough && endsSentence.test(open.text);
      if (open && !isFull && longer.trimEnd().length <= most) open = { at: open.at, text: longer };
      else {
        if (open) passages.push(open);
        open = piece;
      }
    }
  if (open) passages.push(open);
  return passages.map(({ at, text }) => ({ at, text: text.trimEnd() }));
}
