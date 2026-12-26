/** Letters of other alphabets that look like one of ours, in most fonts. */
const alike = new Map(
  Object.entries({
    a: "аɑα",
    c: "сϲ",
    d: "ԁ",
    e: "еҽ",
    g: "ɡց",
    h: "һհ",
    i: "іıι",
    j: "ј",
    k: "кκ",
    l: "ӏⅼ",
    m: "м",
    n: "ոп",
    o: "оοօ",
    p: "рρ",
    q: "ԛզ",
    s: "ѕ",
    t: "тτ",
    u: "սυ",
    v: "ѵν",
    w: "ԝա",
    x: "хχ",
    y: "уү",
  }).flatMap(([ours, others]) => Array.from(others, (other) => [other, ours] as const)),
);

const asItLooks = (text: string) =>
  Array.from(
    text.toLowerCase().normalize("NFD").replaceAll(/\p{M}/gu, ""),
    (letter) => alike.get(letter) ?? letter,
  ).join("");

/** Whether two texts are different and look the same, because letters of another alphabet are in them. */
export const isLookalike = (one: string, other: string) =>
  one !== other && asItLooks(one) === asItLooks(other);

/** An address as a browser writes it, where "аpple.example" with a Russian "а" begins with "xn--". */
export function plainAddress(address: string) {
  if (/^[\u0020-\u007E]*$/u.test(address)) return address;
  const [, name, host] = /^mailto:([^@]*)@(.+)$/iu.exec(address) ?? [];
  if (name !== undefined && host !== undefined && URL.canParse(`https://${host}`))
    return `mailto:${name}@${new URL(`https://${host}`).host}`;
  return URL.canParse(address) ? new URL(address).href : address;
}
