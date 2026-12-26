import { content, defineSite, field } from "pakshi";
import { createSiteWorker } from "pakshi/worker";
import { expect, it, vi } from "vitest";

const site = defineSite({
  name: "Saanjh",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { notes: content({ fields: { text: field.text() } }) },
});

/** A site beside a Runtime that has never heard of it, and says `learns` to its definition. */
function openNewSite(learns: () => Response) {
  const asked: string[] = [];
  let isKnown = false;
  const PAKSHI = {
    fetch: async (request: Request) => {
      const { pathname } = new URL(request.url);
      const text = await request.text();
      asked.push(`${pathname} ${text.slice(0, 30)}`.trim());
      if (pathname === "/release") {
        const answer = learns();
        isKnown = answer.ok;
        return answer;
      }
      if (!isKnown)
        return new Response(null, { status: 409, headers: { "Pakshi-Release": "unknown" } });
      if (pathname === "/pakshi/account/delete") return new Response("Not yet", { status: 409 });
      return pathname === "/call" ? Response.json({ ok: 3 }) : new Response("Thank you");
    },
  };
  const worker = createSiteWorker({
    site,
    handler: { fetch: async () => new Response(`${await site.data.notes.count()} notes`) },
  });
  const open = (path: string, init?: RequestInit) =>
    worker.fetch(new Request(`https://saanjh.example${path}`, init), {
      PAKSHI,
      VERSION: { id: "v1" },
    });
  return { asked, open };
}

it("tells a Runtime what it is, and the first visitor notices nothing", async () => {
  const { asked, open } = openNewSite(() => new Response(null, { status: 204 }));
  const form = { method: "POST", body: "text=Hello", headers: { "Content-Length": "10" } };
  expect(await (await open("/pakshi/forms/notes", form)).text()).toBe("Thank you");
  expect(asked).toEqual([
    "/pakshi/forms/notes text=Hello",
    expect.stringMatching(/^\/release \{"format"/u),
    "/pakshi/forms/notes text=Hello",
  ]);
  expect(await (await open("/")).text()).toBe("3 notes");
});

it("shows a page of Pakshi's that refuses something", async () => {
  const { asked, open } = openNewSite(() => new Response(null, { status: 204 }));
  await open("/pakshi/sign-in");
  const answer = await open("/pakshi/account/delete", { method: "POST", body: "sure=yes" });
  expect([answer.status, await answer.text()]).toEqual([409, "Not yet"]);
  expect(asked.filter((one) => one.startsWith("/pakshi/account/delete"))).toHaveLength(1);
});

it("writes into the log why a Runtime can't use it, and shows visitors none of that", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { open } = openNewSite(() =>
    Response.json({ refused: "The Runtime is too old." }, { status: 422 }),
  );
  const answers = [await open("/"), await open("/pakshi/sign-in")];
  expect(answers.map(({ status }) => status)).toEqual([500, 503]);
  for (const answer of answers) expect(await answer.text()).not.toContain("too old");
  expect(log.mock.calls.flat()).toContainEqual(
    expect.objectContaining({ message: "The Runtime is too old." }),
  );
});
