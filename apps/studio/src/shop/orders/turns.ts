/** So many at a time are quick, and leave room for whatever else the page asks for. */
const atOnce = 4;

/**
 * Does something for each of many, a few at a time and in their order. One that fails doesn't keep the
 * others from it, and it gives what went wrong with which.
 */
export async function inTurns<One>(all: readonly One[], work: (one: One) => Promise<void>) {
  const left = all.values();
  const failed = new Map<One, Error>();
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (const one of left)
        try {
          await work(one);
        } catch (error) {
          failed.set(one, error instanceof Error ? error : new Error(String(error)));
        }
    }),
  );
  return failed;
}
