/**
 * Starts something that nobody waits for. What can go wrong in it is shown to the reader by itself,
 * so a failure that arrives here is a mistake in the code, and the browser reports it as one.
 */
export function inBackground(work: Promise<void>) {
  work.catch(reportError);
}
