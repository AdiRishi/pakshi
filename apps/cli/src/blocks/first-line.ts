/** Says from which version of `pakshi` a file came, in the file itself. */
export function withFirstLine(name: string, text: string, version: string) {
  const says = `Copied from pakshi ${version}. Keep this line, because an update reads it.`;
  return `${name.endsWith(".css") ? `/* ${says} */` : `// ${says}`}\n${text}`;
}

const firstLine = /^(?:\/\/|\/\*) Copied from pakshi (\S+)\. [^\r\n]*\r?\n/u;
/** The version in the first line, or `null` if somebody took it out. */
export const versionIn = (text: string) => firstLine.exec(text)?.[1] ?? null;
export const withoutFirstLine = (text: string) => text.replace(firstLine, "");

const inOrder = new Intl.Collator("en", { numeric: true });
const parts = (version: string) => {
  const [, number = "", early = ""] = /^([^-]*)-?(.*)$/u.exec(version) ?? [];
  return { number, early };
};
/** Whether one version came out before another. 2.0.0-beta.1 comes before 2.0.0. */
export function isOlder(one: string, other: string) {
  const [a, b] = [parts(one), parts(other)];
  const order = inOrder.compare(a.number, b.number);
  if (order !== 0) return order < 0;
  if (!a.early || !b.early) return Boolean(a.early) && !b.early;
  return inOrder.compare(a.early, b.early) < 0;
}
