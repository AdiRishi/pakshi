import { versionHeaderName, whichVersionHeaderName } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { bindings } from "../bindings.ts";
import { onlyDeployer } from "./only-deployer.ts";

const { CANDIDATE, SITE_ADDRESS } = bindings;

async function open(path: string) {
  if (!CANDIDATE) return { status: 404, version: null, text: "This Runtime has no candidate." };
  try {
    const response = await CANDIDATE.fetch(new URL(path, SITE_ADDRESS).href, {
      headers: { [whichVersionHeaderName]: "1" },
      redirect: "manual",
    });
    const { status, headers } = response;
    return { status, version: headers.get(versionHeaderName), text: await response.text() };
  } catch (error) {
    // Its code failed before it could answer. A visitor would get Cloudflare's own page.
    return { status: 500, version: null, text: String(error) };
  }
}

/** Opens a page of the site that no visitor gets yet, for a deployment that tests it. */
export const candidateRoute = HttpRouter.add(
  "GET",
  "/deploy/candidate",
  onlyDeployer(
    Effect.gen(function* () {
      const { url } = yield* HttpServerRequest.HttpServerRequest;
      const path = new URL(url, SITE_ADDRESS).searchParams.get("path") ?? "/";
      return HttpServerResponse.jsonUnsafe(yield* Effect.promise(() => open(path)));
    }),
  ),
);
