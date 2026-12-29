import { authorError } from "./advice.ts";

/** Names that other tools have and Pakshi doesn't, each with what to write in its place. */
export function otherNames(names: Readonly<Record<string, string>>) {
  const refuse = (message: string) => () => {
    throw authorError(message);
  };
  return Object.fromEntries(
    Object.entries(names).map(([name, text]) => [name, refuse(text)] as const),
  );
}
