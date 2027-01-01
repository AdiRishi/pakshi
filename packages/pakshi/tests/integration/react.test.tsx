import { createStaffClient } from "@repo/staff-client";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  HeadContent,
  Outlet,
  Scripts,
} from "@tanstack/react-router";
import { createRequestHandler, defaultStreamHandler } from "@tanstack/react-router/ssr/server";
import { parse } from "node-html-parser";
import { content, defineSite, field, form } from "pakshi";
import { Form, Image, RichText, seoHead, SignIn } from "pakshi/react";
import { prepareRouter } from "pakshi/worker";
import type { ReactNode } from "react";
import { assert, expect, it } from "vitest";

import { test } from "../support/local.ts";
import { openSite } from "../support/site-worker.ts";

const site = defineSite({
  name: "Lagazet",
  timeZone: "Indian/Mauritius",
  languages: ["en-MU"],
  email: { from: "desk@lagazet.example" },
  data: {
    articles: content({
      path: "/news/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        photo: field.image(),
        price: field.money({ currency: "MUR" }),
        body: field.richText({
          blocks: {
            quote: { words: field.text(), said: field.datetime() },
            rainfall: { millimetres: field.number() },
          },
        }),
      },
    }),
    enquiries: form({ fields: { name: field.text() }, staffQuestions: true }),
  },
});

const picture = {
  id: "f1",
  url: "/pakshi/files/f1/a.jpg",
  alt: "The bay",
  width: 800,
  height: 600,
  focus: { x: 0.25, y: 0.5 },
};
const text = (words: string) => ({ type: "text", text: words });
const article = {
  id: "a1",
  title: "Storm",
  photo: { $image: picture },
  price: { $money: [2500, "MUR"] },
  publishedAt: { $date: "2027-02-14T09:00:00.000Z" },
  seo: {
    title: "Storm in the bay",
    description: "It came at night.",
    image: { $image: picture },
    url: "https://saanjh.example/news/storm",
    languages: [],
  },
  body: {
    $text: {
      plain: "It came at night. Stay in.",
      document: {
        type: "doc",
        content: [
          { type: "heading", attrs: { level: 2 }, content: [text("The night")] },
          {
            type: "paragraph",
            content: [
              { ...text("Read this"), marks: [{ type: "link", attrs: { href: "/tides" } }] },
              { ...text(" or that"), marks: [{ type: "link", attrs: { href: "vbscript:run" } }] },
            ],
          },
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableHeader",
                    attrs: { colspan: 1, rowspan: 1 },
                    content: [{ type: "paragraph", content: [text("Wind")] }],
                  },
                  {
                    type: "tableCell",
                    content: [{ type: "paragraph", content: [text("90 km/h")] }],
                  },
                ],
              },
            ],
          },
          {
            type: "block",
            attrs: {
              id: "b1",
              block: "quote",
              values: { words: "Stay in.", said: { $date: "2026-02-14T09:00:00.000Z" } },
            },
          },
          {
            type: "block",
            attrs: { id: "b2", block: "rainfall", values: { millimetres: 120 } },
          },
        ],
      },
    },
  },
};

/** A server render as TanStack Start does it, which also sends the loader's data to the browser. */
function render(component: () => ReactNode, loader: () => Promise<object | null>) {
  const rootRoute = createRootRoute({
    component: () => (
      <html lang="en">
        <head>
          <HeadContent />
        </head>
        <body>
          <Outlet />
          <Scripts />
        </body>
      </html>
    ),
  });
  const page = createRoute({ getParentRoute: () => rootRoute, path: "/", loader, component });
  const openRouter = prepareRouter(() =>
    createRouter({
      routeTree: rootRoute.addChildren([page]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    }),
  );
  return async (request: Request) => {
    const router = await openRouter();
    return createRequestHandler({ request, createRouter: () => router })(defaultStreamHandler);
  };
}

const documentOf = async (response: Response) => parse(await response.text());

it("renders a published article with responsive images, safe links and typed blocks", async () => {
  function Page({ entry }: { entry: Awaited<ReturnType<typeof read>> }) {
    return (
      <>
        <Image image={entry.photo} priority />
        <RichText
          value={entry.body}
          blocks={{
            quote: ({ id, words, said }) => <q id={id}>{`${words} ${said.getUTCFullYear()}`}</q>,
            rainfall: ({ id, millimetres }) => <aside id={id}>{`${millimetres} mm`}</aside>,
          }}
        />
        <b>{entry.price.text}</b>
      </>
    );
  }
  const read = async () => {
    const entry = await site.data.articles.get({ id: "a1" });
    if (!entry) throw new Error("There is no article.");
    return entry;
  };
  let loaded: Awaited<ReturnType<typeof read>> | undefined;
  const pages = render(
    () => loaded && <Page entry={loaded} />,
    async () => (loaded = await read()),
  );
  const { open } = openSite(site, { answer: () => article, pages });
  const page = await documentOf(await open("/"));

  const photo = page.querySelector("img");
  assert.isNotNull(photo);
  expect(photo.getAttribute("src")).toBe("https://saanjh.example/pakshi/files/f1/a.jpg");
  expect(photo.getAttribute("srcset")).toContain("/pakshi/files/f1/a.jpg?width=640 640w");
  expect(photo.getAttribute("srcset")).not.toContain("width=1280");
  expect(photo.getAttribute("style")).toMatch(/--pakshi-focus:\s*25% 50%/u);

  expect(page.querySelector("h2")?.text).toBe("The night");
  const paragraph = page.querySelector("p");
  assert.isNotNull(paragraph);
  expect(paragraph.text).toBe("Read this or that");
  expect(
    paragraph.querySelectorAll("a").map((link) => [link.getAttribute("href"), link.text]),
  ).toEqual([["/tides", "Read this"]]);
  expect(page.querySelector("table th")?.text).toBe("Wind");
  expect(page.querySelector("table td")?.text).toBe("90 km/h");
  expect(page.querySelector("q#b1")?.text).toBe("Stay in. 2026");
  expect(page.querySelector("aside#b2")?.text).toBe("120 mm");
  expect(page.querySelector("b")?.text).toMatch(/^Rs\s?25\.00$/u);
});

it("gives search engines full addresses", async () => {
  const { visit } = openSite(site, { answer: () => article });
  const { result } = await visit(() => site.data.articles.get({ id: "a1" }));
  const { meta, links } = seoHead(result?.seo);

  expect(meta).toContainEqual({ title: "Storm in the bay" });
  expect(meta).toContainEqual({
    property: "og:image",
    content: "https://saanjh.example/pakshi/files/f1/a.jpg",
  });
  expect(links).toContainEqual({ rel: "canonical", href: "https://saanjh.example/news/storm" });
  expect(seoHead(undefined)).toEqual({ meta: [], links: [] });
});

test("saves answers to staff questions and shows thanks without JavaScript", async ({ local }) => {
  const pages = render(
    () => (
      <Form
        to="enquiries"
        button={<button>Send</button>}
        thanks="Thank you."
        showThanks={(text) => <div className="card">{text}</div>}
      >
        <input name="name" aria-label="Your name" />
      </Form>
    ),
    async () => null,
  );
  const { runtime, visit } = await local.site(site);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const collection = "enquiries";
  await staff.call("records.save_questions", {
    collection,
    revision: null,
    questions: [{ id: "phone", field: { kind: "text", label: "Your phone", format: "phone" } }],
  });
  const { open } = openSite(site, { runtime: runtime.ask, pages });
  const asBrowser = { headers: { Accept: "text/html,*/*" } };
  const from = "https://saanjh.example/?from=news";
  const page = await documentOf(await open(from, asBrowser));
  const enquiry = page.querySelector("form");
  assert.isNotNull(enquiry);
  expect(enquiry.closest("[hidden]")).toBeNull();
  expect(enquiry.id).toBe("form-enquiries");
  const action = enquiry.getAttribute("action");
  expect.assert(action === "/pakshi/forms/enquiries");
  const method = enquiry.getAttribute("method");
  expect.assert(method?.toLowerCase() === "post");
  expect(enquiry.getAttribute("enctype")).toBe("multipart/form-data");
  const revision = enquiry.querySelector('input[name="pakshi.question-revision"]');
  expect(revision?.getAttribute("type")).toBe("hidden");
  const name = enquiry.querySelector('input[aria-label="Your name"]');
  const phone = enquiry.querySelector('input[type="tel"]');
  const send = enquiry.querySelector("button:not([disabled])");
  assert.isNotNull(name);
  assert.isNotNull(phone);
  assert.isNotNull(send);
  expect(phone.closest("label")?.text.trim()).toBe("Your phone");
  expect(send.text).toBe("Send");
  expect(phone.range[0]).toBeLessThan(send.range[0]);
  name.setAttribute("value", "Asha");
  phone.setAttribute("value", "+23052551234");

  await runtime.advanceTo(new Date(site.now().getTime() + 60_000));
  const body = new FormData();
  for (const input of enquiry.querySelectorAll("input[name]:not([disabled])")) {
    const key = input.getAttribute("name");
    if (key) body.append(key, input.getAttribute("value") ?? "");
  }
  const response = await open(action, {
    method,
    body,
    headers: { ...asBrowser.headers, Referer: from },
    redirect: "manual",
  });
  expect(response.status).toBe(303);
  const back = response.headers.get("Location");
  assert.isNotNull(back);
  expect(back).toContain("/?from=news&sent=enquiries#form-enquiries");
  const sent = await documentOf(await open(back, asBrowser));
  expect(sent.querySelector("#form-enquiries .card")?.text).toBe("Thank you.");
  expect(sent.querySelector("form")).toBeNull();
  const { result } = await visit(() => site.system.data.enquiries.list({ limit: 10 }));
  expect(result.items).toMatchObject([
    { name: "Asha", answers: [{ question: "Your phone", answer: "+23052551234" }] },
  ]);

  await staff.call("forms.save_settings", {
    collection,
    revision: null,
    notify: null,
    reply: {},
    thanks: { "en-MU": "We have it.\n\nOpen until six,\nand on Saturday." },
  });
  const updated = await documentOf(await open(back, asBrowser));
  const paragraphs = updated.querySelectorAll("#form-enquiries .card p");
  expect(paragraphs[0]?.text).toBe("We have it.");
  const lineBreak = paragraphs[1]?.querySelector("br");
  expect(lineBreak?.previousSibling?.text).toBe("Open until six,");
  expect(lineBreak?.nextSibling?.text).toBe("and on Saturday.");
});

it("shows Pakshi's sign-in page, which knows where the visitor was", async () => {
  const pages = render(
    () => <SignIn />,
    async () => null,
  );
  const { open } = openSite(site, { pages });
  const shown = async (path: string, from: string) =>
    (await open(path, { headers: { Referer: from } })).text();
  const news = "https://saanjh.example/news?page=2&q=tea";
  const back = '<iframe src="/pakshi/sign-in?returnTo=%2Fnews%3Fpage%3D2%26q%3Dtea"';
  expect(await shown("/?returnTo=%2Fnews%3Fpage%3D2%26q%3Dtea", "")).toContain(back);
  expect(await shown("/", news)).toContain(back);
  // Pakshi's page then knows where the site wants them to start.
  expect(await shown("/", "https://elsewhere.example/news")).toContain('src="/pakshi/sign-in"');
});
