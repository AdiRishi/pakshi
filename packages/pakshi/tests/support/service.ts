import { AsyncLocalStorage } from "node:async_hooks";

import { beforeAll, vi } from "vitest";

type Service = (request: Request) => Promise<Response>;
const receivers = new AsyncLocalStorage<Service>();

beforeAll(() => {
  vi.stubGlobal("fetch", (url: RequestInfo | URL, init?: RequestInit) => {
    const receive = receivers.getStore();
    if (!receive) throw new Error("No test service is listening.");
    return receive(new Request(url, init));
  });
  return () => void vi.unstubAllGlobals();
});

export const withService = <Result>(receive: Service, run: () => Result) =>
  receivers.run(receive, run);
