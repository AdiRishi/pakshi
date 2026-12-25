interface Asked {
  readonly project: string;
  readonly door: string;
  readonly path: string;
}

/** Workers for Platforms only runs on Cloudflare. This one has the projects that `answers` has. */
export function fakeNamespace(answers: {
  readonly [project: string]: (request: Request) => Promise<Response> | Response;
}) {
  const asked: Asked[] = [];
  const namespace: Pick<DispatchNamespace, "get"> = {
    get: (project, args) => {
      const answer = answers[project];
      const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        // As Cloudflare says it.
        if (!answer) throw new Error("Worker not found.");
        const request = new Request(input, init);
        const { pathname } = new URL(request.url);
        asked.push({ project, door: args?.["props"]?.door ?? "none", path: pathname });
        return answer(request);
      };
      // SAFETY: The edge only calls `fetch` in these tests.
      return { fetch } as Fetcher;
    },
  };
  return { asked, get: namespace.get };
}
