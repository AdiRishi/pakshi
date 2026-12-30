import { once } from "node:events";
import { createServer } from "node:net";

async function isFree(port: number) {
  const server = createServer().listen(port, "127.0.0.1");
  try {
    await once(server, "listening");
  } catch {
    return false;
  }
  server.close();
  await once(server, "close");
  return true;
}

/**
 * Above these, the system hands out ports to other programs, also between a look and its use. Below
 * them is 10080, which `fetch` and browsers refuse.
 */
const anyPort = () => 11_000 + Math.floor(Math.random() * 19_000);

/** Prefer the requested port, leaving the reserved port free for a server that starts later. */
export async function freePort(wanted = anyPort(), reserved?: number) {
  let port = wanted;
  while (port === reserved || !(await isFree(port))) port = anyPort();
  return port;
}
