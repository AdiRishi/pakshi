import { assert, expect } from "vitest";

import { onSite, readEmails, settle } from "./studio.ts";

export function openVisitor(initial?: string) {
  const cookies = new Map<string, string>();

  function remember(value: string) {
    const [name = "", token = ""] = value.split(";")[0]?.split("=") ?? [];
    cookies.set(name, token);
  }
  if (initial) remember(initial);
  const cookie = () => [...cookies].map((pair) => pair.join("=")).join("; ");

  async function visit(path: string, form: Record<string, string>) {
    const answer = await onSite(`/pakshi${path}`, {
      method: "POST",
      headers: { Cookie: cookie(), Origin: "https://site.example" },
      redirect: "manual",
      body: new URLSearchParams(form),
    });
    for (const value of answer.headers.getSetCookie()) remember(value);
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

  return { cookie, visit, requestCode, session: () => cookies.get("__Host-pakshi-session") };
}
