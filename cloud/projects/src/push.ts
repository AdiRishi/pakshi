const none = "0".repeat(40);
/** Git writes some 300 bytes before the files: the parent that it doesn't have, and one update. */
const longestStart = 4096;

/** The lines before the files, or `null` while the end of them isn't there yet. */
function readLines(start: string) {
  const lines: string[] = [];
  for (let at = 0; ;) {
    const length = Number.parseInt(start.slice(at, at + 4), 16);
    if (start.length < at + 4 || start.length < at + length) return null;
    if (!(length > 4)) return lines;
    lines.push(start.slice(at + 4, at + length));
    at += length;
  }
}

/** One new commit for the branch, and nothing about any other name. */
const isUpdateOf = (branch: string, lines: readonly string[]) => {
  const [update = "", ...others] = lines.filter((line) => !line.startsWith("shallow "));
  const [, commit, name] = /^[0-9a-f]{40} ([0-9a-f]{40}) ([^\0\n]+)/u.exec(update) ?? [];
  return !others.length && name === branch && commit !== none;
};

/**
 * The body of a push, or `null` if it does anything but save one commit in the branch. Git says at
 * its start in plain text what it changes. Only that is read here, and the files pass by.
 */
export async function takePush(body: ReadableStream<Uint8Array>, branch: string) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let start = "";
  let lines: readonly string[] | null = null;
  while (lines === null) {
    const { value, done } = await reader.read();
    if (done || start.length > longestStart) return null;
    chunks.push(value);
    // One letter for each byte, because the lengths in it count bytes.
    start += new TextDecoder("latin1").decode(value.subarray(0, longestStart));
    lines = readLines(start);
  }
  reader.releaseLock();
  if (!isUpdateOf(branch, lines)) return null;
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const pass = async () => {
    const writer = writable.getWriter();
    for (const chunk of chunks) await writer.write(chunk);
    writer.releaseLock();
    await body.pipeTo(writable);
  };
  // Whoever reads the other end hears of a failure.
  pass().catch(() => {});
  return readable;
}
