import { versionHeaderName, whichVersionHeaderName } from "@repo/definition/hosting";

import { bindings } from "../bindings.ts";

const { CANDIDATE, SITE_ADDRESS } = bindings;

/** Opens a page of the site that no visitor gets yet, for a deployment that tests it. */
export async function openCandidate(path: string) {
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
