import { setCookie } from "@tanstack/react-start/server";
import { issueGuest, type RuntimeBinding } from "pakshi/server";

/** Recognises a browser without an account, by a private ID in a cookie. */
export function recogniseBrowser(request: Request, runtime: RuntimeBinding) {
  const cookies = request.headers.get("Cookie") ?? "";
  const guest = /(?:^|;\s*)__Host-guest=([^;]+)/u.exec(cookies)?.[1];
  return {
    guest,
    /** Gives the browser its ID. Call it in the loader of a page with a form or a shop. */
    remember: async () => {
      const issued = await issueGuest(runtime, guest);
      if (issued === guest) return;
      setCookie("__Host-guest", issued, {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 365 * 24 * 60 * 60,
      });
    },
  };
}
