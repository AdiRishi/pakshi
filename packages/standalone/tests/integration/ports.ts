import { randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";

export const target = { accountId: "a".repeat(32), name: "walks" };

/** Picks a port below the range that the system hands to other processes. */
export async function freePort(): Promise<number> {
  const port = randomInt(20_000, 32_000);
  const server = createServer().listen(port, "localhost");
  try {
    await once(server, "listening");
  } catch {
    return freePort();
  }
  server.close();
  await once(server, "close");
  return port;
}
