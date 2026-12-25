/** What was thrown, which JavaScript lets be anything. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters
export const toError = (thrown: unknown) =>
  thrown instanceof Error ? thrown : new Error(String(thrown));
