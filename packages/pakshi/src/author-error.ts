// A site can change an error's message before rethrowing it. Only the original advice is for the log.
const advice = new WeakMap<Error, string>();

/** Keep submitted values and paths in the exception only. The advice must be safe for operators. */
export function authorError(guidance: string, detail = guidance) {
  const error = new Error(detail);
  advice.set(error, guidance);
  return error;
}

export const adviceFor = <Thrown>(error: Thrown) =>
  error instanceof Error ? advice.get(error) : undefined;

/** Only Pakshi's own wrappers may pass on the original guidance. */
export function keepAdvice(error: Error) {
  const guidance = adviceFor(error.cause);
  if (guidance) advice.set(error, guidance);
  return error;
}
