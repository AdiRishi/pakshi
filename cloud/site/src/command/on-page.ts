import { Refused } from "@repo/cloud-contract";

const sentences = new WeakMap<Error, string>();

/** A refusal that names a command to whoever sits at a terminal, and says the same on a page without it. */
export function refusedOnPage({
  reason,
  onPage,
}: {
  readonly reason: string;
  readonly onPage: string;
}) {
  const refused = new Refused({ reason });
  sentences.set(refused, onPage);
  return refused;
}

export const sentenceOnPage = (error: Error) => sentences.get(error);
