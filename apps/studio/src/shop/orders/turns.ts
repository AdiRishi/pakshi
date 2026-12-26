/** So many at a time are quick, and leave room for whatever else the page asks for. */
const atOnce = 4;

/** Does something for each of many, a few at a time and in their order. */
export async function inTurns<One>(all: readonly One[], work: (one: One) => Promise<void>) {
  const left = all.values();
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (const one of left) await work(one);
    }),
  );
}
