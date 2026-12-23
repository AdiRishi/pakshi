const unanswered = new Map<string, string>();

/**
 * Sends a write with an idempotency key. A write that got no answer keeps its key for as long as
 * Studio stays open, so sending the same input again can never apply it twice.
 */
export async function once<Input, Result>(
  operation: string,
  input: Input,
  send: (input: Input, idempotencyKey: string) => Promise<Result>,
) {
  const attempt = JSON.stringify([operation, input]);
  const key = unanswered.get(attempt) ?? crypto.randomUUID();
  unanswered.set(attempt, key);
  const result = await send(input, key);
  unanswered.delete(attempt);
  return result;
}
