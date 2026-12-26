import { button, form as formTo, hidden, html, inBold, show } from "@repo/pages";

import { linkPath } from "../sign-in/link.ts";
import { forVisitors } from "../texts/index.ts";
import { codePath } from "./paths.ts";
import { accountRoute, type PageServices } from "./route.ts";

export const linkRoutes = [
  /** Only asks, because a chat that shows a preview of the link opens it too. */
  accountRoute<PageServices>("GET", linkPath, (visit) => {
    const { searchParams } = visit.url;
    const email = searchParams.get("email") ?? "";
    const say = forVisitors.in(visit.language);
    const body = html`<p class="lead">${inBold(say("linkLead", { email }), email)}</p>
      ${formTo(
        { to: codePath },
        hidden("email", email),
        hidden("code", searchParams.get("code") ?? ""),
        button(say("signIn")),
      )}`;
    return show(visit, { title: say("signIn"), body });
  }),
];
