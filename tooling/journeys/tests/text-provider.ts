import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Stands in for a clinic's text message provider and records what it was asked to send. */
export async function textProvider() {
  const received: { authorization: string | undefined; body: string }[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => (body += part));
    request.on("end", () => {
      received.push({ authorization: request.headers.authorization, body });
      response.end("sent");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: A server that listens on a TCP port has this kind of address.
  const { port } = server.address() as AddressInfo;
  return {
    received,
    url: `http://127.0.0.1:${port}/sms`,
    [Symbol.asyncDispose]: async () => void server.close(),
  };
}
