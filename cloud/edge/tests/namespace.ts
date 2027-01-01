/** Workers for Platforms is remote only. Each namespace has its own deployed script names. */
export function fakeNamespace(answers: {
  readonly [script: string]: (
    request: Request,
    privileged: boolean,
    limits: DynamicDispatchLimits | undefined,
  ) => Promise<Response> | Response;
}): DispatchNamespace {
  return {
    get: (script, args, options) => {
      const answer = answers[script];
      const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        // As Cloudflare says it.
        if (!answer) throw new Error("Worker not found.");
        return answer(new Request(input, init), args?.["props"] !== undefined, options?.limits);
      };
      // SAFETY: The edge only calls `fetch` in these tests.
      return { fetch } as Fetcher;
    },
  };
}
