import { Files } from "@repo/files";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import { ListeningFailed } from "../listening/listening.ts";
import { cantRead, gone } from "./refusals.ts";

export interface Slice {
  readonly offset: number;
  readonly length: number;
}

/**
 * A file that is too large for the memory, and is read in parts. Nobody knows what it holds, so this
 * is where a file that claims too much is refused.
 */
export interface Recording {
  readonly bytes: number;
  /**
   * Reads these slices, which are in order, and joins them, up to the end of the file. It reads
   * everything from the first to the last, so that the sound of a film comes with one request, and
   * keeps only the slices.
   */
  readonly read: (
    slices: readonly Slice[],
  ) => Effect.Effect<
    Uint8Array<ArrayBuffer>,
    ListeningFailed | Effect.Error<ReturnType<typeof cantRead>>
  >;
}

/** The tables of a film of ten hours are smaller. A Worker has 128 MB for all that it does. */
const mostBytes = 16 * 1024 * 1024;
/** A good file needs about ten. */
const mostReads = 200;

export const endOf = ({ offset, length }: Slice) => offset + length;

async function keep(
  body: ReadableStream<Uint8Array>,
  slices: readonly Slice[],
  { offset, length }: Slice,
) {
  const kept = new Uint8Array(length);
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
  const reads = yield* Ref.make(0);
  return {
    bytes,
    read: Effect.fnUntraced(function* (asked) {
      const slices = asked.flatMap(({ offset, length }) =>
        offset < bytes && length > 0 ? [{ offset, length: Math.min(length, bytes - offset) }] : [],
      );
      const length = slices.reduce((sum, slice) => sum + slice.length, 0);
      const isMixedUp = slices.some(
        (slice, index) => index > 0 && slice.offset < endOf(slices[index - 1] ?? slice),
      );
      if (
        isMixedUp ||
        length > mostBytes ||
        (yield* Ref.updateAndGet(reads, (count) => count + 1)) > mostReads
      )
        return yield* cantRead();
      const [first] = slices;
      const last = slices.at(-1);
      if (!first || !last) return new Uint8Array();
      const { offset } = first;
      const body = yield* files.readPart(id, { offset, length: endOf(last) - offset }).pipe(
        // The bucket fails with a defect, and that isn't the fault of the file.
        Effect.catchDefect((cause) => Effect.fail(new ListeningFailed({ cause }))),
      );
      if (!body) return yield* gone();
      return yield* Effect.tryPromise({
        try: () => keep(body, slices, { offset, length }),
        catch: (cause) => new ListeningFailed({ cause }),
      });
    }),
  } satisfies Recording;
});
