import { chooseLanguage, offline } from "@repo/definition/texts";
import { formInputs, formProtected, turnstileAction } from "@repo/definition/wire";

import { currentContext } from "../calling/context.ts";
import type { FormName } from "../react/form-parts.ts";
import { checkSender } from "./check-sender.ts";

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

function markup(action: string, nonce: string, thanks?: string) {
  const { site, reads } = currentContext();
  const say = offline.in(chooseLanguage(reads, site.definition));
  const mode = thanks === undefined ? "data-native" : `data-thanks="${escape(thanks)}"`;
  return `<div data-pakshi-verify="${action}" ${mode} data-checking="${escape(say("checking"))}" data-uncertain="${escape(say("broke"))}" data-unavailable="${escape(say("unavailable"))}"><noscript>${escape(say("scriptsRequired"))}</noscript><span role="alert"></span></div><script nonce="${escape(nonce)}" src="/pakshi/turnstile.js" defer></script>`;
}

/** HTML beside the submit button on a page that posts to /pakshi/forms/:name. */
export async function formChallenge(name: FormName, thanks: string, nonce = "") {
  if (!formProtected(currentContext().site.definition, name)) return "";
  return markup(await turnstileAction("form", name), nonce, thanks);
}

/** Declare once per site-owned POST route. Verify after checking origin and size, before doing work. */
export function turnstileRoute(name: string) {
  const action = () => turnstileAction("action", name);
  return {
    async html(nonce = "") {
      return markup(await action(), nonce);
    },
    async verify(form: FormData) {
      try {
        await checkSender(currentContext(), { action: await action(), form, inputs: "turnstile" });
      } finally {
        form.delete(formInputs.turnstile);
      }
    },
  };
}
