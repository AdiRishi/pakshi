/** How wide the letters of Grenze Black are, in hundredths of their size. */
const widths = new Map(
  Object.entries({
    16: " ",
    25: ".:;jl,’",
    29: "i-()",
    33: "f!J",
    36: "It",
    41: "crs1/z",
    45: "e35Sg“”",
    49: "vy27Cabdhpqx689",
    53: "FLZknou4?«»E0",
    60: "PTBGOQYDR&",
    68: "AKNVUXHæ",
    74: "wœm",
    90: "M%W",
  }).flatMap(([width, letters]) =>
    Array.from(letters, (letter) => [letter, Number(width)] as const),
  ),
);

const widthOf = (text: string) =>
  Array.from(text.normalize("NFKD").replace(/\p{M}/gu, "")).reduce(
    (sum, letter) => sum + (widths.get(letter) ?? 50),
    0,
  );

interface Setting {
  readonly lines: readonly string[];
  readonly unevenness: number;
}

/** The most even way to set the words on this many lines. */
function setLines(
  words: readonly string[],
  count: number,
  settings = new Map<string, Setting>(),
): Setting {
  if (count === 1) {
    const line = words.join(" ");
    return { lines: [line], unevenness: widthOf(line) ** 2 };
  }
  // Every recursive call sets a suffix of the same headline.
  const key = `${words.length}/${count}`;
  const saved = settings.get(key);
  if (saved) return saved;

  const setting = words
    .slice(0, words.length - count + 1)
    .map((_, last) => {
      const first = words.slice(0, last + 1).join(" ");
      const rest = setLines(words.slice(last + 1), count - 1, settings);
      return {
        lines: [first, ...rest.lines],
        unevenness: widthOf(first) ** 2 + rest.unevenness,
      };
    })
    .reduce((best, one) => (one.unevenness < best.unevenness ? one : best));
  settings.set(key, setting);
  return setting;
}

/**
 * A headline set like a newsagent's bill: every line is as large as the paper allows. The server
 * works out the sizes, so a new title from Studio fits without JavaScript.
 */
export function Headline({ title, lang, href }: { title: string; lang: string; href?: string }) {
  const words = title.split(/ (?![:;!?»])/);
  const count = Math.min(words.length, 5, Math.max(1, Math.round(widthOf(title) / 650)));
  const lines = setLines(words, count).lines.map((line, place) => (
    <span
      className="line"
      key={place}
      style={{ fontSize: `${Math.min(24, 9700 / widthOf(line)).toFixed(2)}cqi` }}
    >
      {line}{" "}
    </span>
  ));
  // A screen reader would pause after each line.
  return (
    <h1 className="fitted" lang={lang} aria-label={title}>
      {href ? (
        <a href={href} aria-label={title}>
          {lines}
        </a>
      ) : (
        lines
      )}
    </h1>
  );
}
