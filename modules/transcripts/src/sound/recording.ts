import { Files } from "@repo/files";
import { staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

export interface Slice {
  readonly offset: number;
  readonly length: number;
}

/** A file that is too large for the memory, and is read in parts. */
export interface Recording {
  readonly bytes: number;
  /**
   * Reads these slices, which are in order, and joins them. It reads everything from the first to the
   * last, so that the sound of a film comes with one request, and keeps only the slices.
   */
  readonly read: (slices: readonly Slice[]) => Effect.Effect<Uint8Array<ArrayBuffer>, Gone>;
}

type Gone = Effect.Error<ReturnType<typeof gone>>;
export const gone = () =>
  staffRefusal("not_found", {
    en: "This recording isn't there any more.",
    fr: "Cet enregistrement n'est plus là.",
  });

export const endOf = ({ offset, length }: Slice) => offset + length;

async function keep(body: ReadableStream<Uint8Array>, slices: readonly Slice[], offset: number) {
  const kept = new Uint8Array(slices.reduce((sum, { length }) => sum + length, 0));
  let filled = 0;
  let at = offset;
  let next = 0;
  for await (const chunk of body) {
    const end = at + chunk.length;
    for (let slice = slices[next]; slice && slice.offset < end; slice = slices[next]) {
      const part = chunk.subarray(Math.max(slice.offset - at, 0), endOf(slice) - at);
      kept.set(part, filled);
      filled += part.length;
      if (endOf(slice) > end) break;
      next += 1;
    }
    at = end;
  }
  return kept.subarray(0, filled);
}

export const openRecording = Effect.fnUntraced(function* (id: string, bytes: number) {
  const files = yield* Files;
  return {
    bytes,
    read: Effect.fnUntraced(function* (slices) {
      const [first] = slices;
      const last = slices.at(-1);
      if (!first || !last || first.offset >= bytes) return new Uint8Array();
      const { offset } = first;
      const body = yield* files.readPart(id, { offset, length: endOf(last) - offset });
      if (!body) return yield* gone();
      return yield* Effect.promise(() => keep(body, slices, offset));
    }),
  } satisfies Recording;
});
