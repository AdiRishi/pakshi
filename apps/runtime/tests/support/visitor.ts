import { assert, expect } from "vitest";

import { onSite, readEmails, settle } from "./studio.ts";

export function openVisitor() {
  const cookies = new Map<string, string>();

  async function visit(path: string, form: Record<string, string>) {
    const Cookie = [...cookies].map((pair) => pair.join("=")).join("; ");
    const answer = await onSite(`/pakshi${path}`, {
      method: "POST",
      headers: { Cookie, Origin: "https://site.example" },
      redirect: "manual",
      body: new URLSearchParams(form),
    });
    for (const cookie of answer.headers.getSetCookie()) {
      const [name = "", value = ""] = cookie.split(";")[0]?.split("=") ?? [];
      cookies.set(name, value);
    }
    return answer;
  }

  async function requestCode(email: string, returnTo = "/") {
    const before = (await readEmails()).length;
    const start = await visit("/sign-in", { email, returnTo });
    expect(start.status).toBe(200);
    await settle();
    const sent = (await readEmails()).slice(before).filter(({ to }) => to === email);
    expect(sent).toHaveLength(1);
    const code = /\d{4} \d{4}/u.exec(sent[0]?.text ?? "");
    assert.isNotNull(code);
    return { email, returnTo, code: code[0] };
  }

  return { visit, requestCode, session: () => cookies.get("__Host-pakshi-session") };
}
