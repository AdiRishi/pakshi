import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";

async function probe(port: number) {
  const server = createServer().listen(port, "127.0.0.1");
  await once(server, "listening");
  // SAFETY: It listens on a port, and only a socket file gives a string here.
  const { port: found } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return found;
}

/** This port if nothing uses it, or else any that is free. */
export const freePort = (wanted = 0) => probe(wanted).catch(() => probe(0));
