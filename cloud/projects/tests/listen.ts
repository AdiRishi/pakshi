import { createServer, type IncomingMessage } from "node:http";
import { buffer } from "node:stream/consumers";

import * as Predicate from "effect/Predicate";

/** Answers what `passOn` sent here from another process, as the address that it asked would. */
export async function answerPassedOn(request: IncomingMessage, fetch: typeof globalThis.fetch) {
  const { "pakshi-try-url": url, host: _, ...headers } = request.headersDistinct;
  const { method = "GET" } = request;
  const body = new Uint8Array(await buffer(request));
  return fetch(url?.[0] ?? "", {
    method,
    headers: Object.entries(headers).flatMap(([name, values = []]) =>
      values.map((value): [string, string] => [name, value]),
    ),
    ...(method !== "GET" && method !== "HEAD" && { body }),
  });
}

/** A server on this computer, for a program that a test runs in another process. */
export async function listen(answer: (request: IncomingMessage) => Promise<Response>) {
  const server = createServer((request, response) => {
    answer(request).then(
      async (found) => {
        response.writeHead(found.status, [...found.headers].flat());
        response.end(Buffer.from(await found.arrayBuffer()));
      },
      (error: Error) => response.destroy(error),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || Predicate.isString(address)) throw new Error("It has no port.");
  return {
    address: `http://127.0.0.1:${address.port}/`,
    stop: () => void server.close(),
  };
}
