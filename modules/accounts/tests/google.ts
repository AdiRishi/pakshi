import type { Join, SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, vi } from "vitest";

import type { Browser } from "./browser.ts";
import { openSite } from "./site.ts";

export const googleAccessToken = "simulated-google-access-token";

/** Each provider callback gets an independent code, even when two sites sign in at once. */
export function simulateGoogle() {
  const part = (value: Json) =>
    new TextEncoder()
      .encode(JSON.stringify(value))
      .toBase64({ alphabet: "base64url", omitPadding: true });
  const provider = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    expect(request.url).toBe("https://oauth2.googleapis.com/token");
    const code = new URLSearchParams(await request.text()).get("code");
    const google = profiles.get(code ?? "");
    if (!google) return Response.json({ error: "invalid_grant" }, { status: 400 });
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: "https://accounts.google.com",
      aud: "client",
      iat: now,
      exp: now + 3600,
      sub: `google-${google.email}`,
      name: "Asha Rao",
      email_verified: true,
      ...google,
    };
    const id_token = `${part({ alg: "RS256", kid: "1" })}.${part(claims)}.x`;
    return Response.json({
      id_token,
      access_token: googleAccessToken,
      token_type: "Bearer",
      expires_in: 3599,
    });
  });
  return () => {
    provider.mockRestore();
  };
}

interface Profile {
  email: string;
  hd?: string;
  sub?: string;
}
const profiles = new Map<string, Profile>();

export async function openWithGoogle(
  join: Join = "anyone",
  pages: SiteDefinition["pages"] = {},
  options: {
    turnstile?: boolean;
    signInWith?: NonNullable<SiteDefinition["accounts"]>["signInWith"];
  } = {},
) {
  const { signInWith = ["email", "google"], ...settings } = options;
  const site = await openSite({ accounts: { join, signInWith }, pages, ...settings });
  const goToGoogle = async (browser: Browser) => {
    const { url } = await browser.submit(
      await browser.open(`/pakshi/sign-in?returnTo=/courses`),
      "/pakshi/sign-in/google",
    );
    expect(url.origin).toBe("https://accounts.google.com");
    return url.searchParams;
  };
  const comeBack = async (browser: Browser, sent: URLSearchParams, profile: Profile) => {
    expect(sent.get("redirect_uri")).toBe("https://school.example/pakshi/auth/callback/google");
    const code = crypto.randomUUID();
    profiles.set(code, profile);
    try {
      const answer = new URLSearchParams({ state: sent.get("state") ?? "", code });
      return await browser.open(`/pakshi/auth/callback/google?${answer.toString()}`);
    } finally {
      profiles.delete(code);
    }
  };
  return {
    ...site,
    goToGoogle,
    comeBack,
    /** Goes there and back as somebody with this address. */
    comeWithGoogle: async (browser: Browser, email: string, hd?: string, sub?: string) => {
      return comeBack(browser, await goToGoogle(browser), {
        email,
        ...(hd && { hd }),
        ...(sub && { sub }),
      });
    },
  };
}
