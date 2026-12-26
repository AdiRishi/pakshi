import { env } from "cloudflare:workers";

import { scriptNames } from "../src/names.ts";

interface Asked {
  readonly project: string;
  readonly door: string;
  readonly path: string;
}

/**
 * Workers for Platforms only runs on Cloudflare. This one has the scripts of the projects and the
 * previews that `answers` has.
 */
export function fakeNamespace(answers: {
  readonly [project: string]: (request: Request) => Promise<Response> | Response;
}) {
  const asked: Asked[] = [];
  const namespace: Pick<DispatchNamespace, "get"> = {
    get: (script, args) => {
      const isOf = (name: string) =>
        Object.values(scriptNames).some((nameOf) => nameOf(env.INSTALLATION, name) === script);
      const project = Object.keys(answers).find(isOf) ?? "";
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
