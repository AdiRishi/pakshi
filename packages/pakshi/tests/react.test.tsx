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
import { content, defineSite, field, form } from "pakshi";
import { Form, Image, RichText, seoHead, SignIn } from "pakshi/react";
import { prepareRouter } from "pakshi/worker";
import type { ReactNode } from "react";
import { expect, it } from "vitest";

import { openSite } from "./support/site-worker.ts";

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

it("shows an article from the server, with its data in a form that the browser can read", async () => {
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
  const html = await (await open("/")).text();

  expect(html).toContain('src="https://saanjh.example/pakshi/files/f1/a.jpg"');
  expect(html).toContain("/pakshi/files/f1/a.jpg?width=640 640w");
  expect(html).not.toContain("width=1280");
  expect(html).toContain("--pakshi-focus:25% 50%");
  expect(html).toContain('<h2>The night</h2><p><a href="/tides">Read this</a> or that</p>');
  expect(html).toMatch(
    /<table><tbody><tr><th[^>]*><p>Wind<\/p><\/th><td><p>90 km\/h<\/p><\/td><\/tr>/u,
  );
  expect(html).toContain('<q id="b1">Stay in. 2026</q><aside id="b2">120 mm</aside>');
  expect(html).toMatch(/<b>Rs\s?25\.00<\/b>/u);
  // What the browser gets to start from.
  expect(html).toContain("minorUnits:2500");
  expect(html).toContain("2027-02-14T09:00:00.000Z");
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

it("shows the staff's questions in a form that also works without JavaScript", async () => {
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
  const questions = [
    { id: "q1", revision: "r1", field: { kind: "text", label: "Your phone", format: "phone" } },
  ];
  let thanks: string | null = null;
  const { open, calls } = openSite(site, {
    answer: ({ call }) => (call === "forms.thanks" ? thanks : { enquiries: questions }),
    pages,
  });

  const asBrowser = { headers: { Accept: "text/html,*/*" } };
  const html = await (await open("/", asBrowser)).text();
  // Later parts of a page are in a hidden element, which only a script brings to their place.
  expect(html.slice(0, html.indexOf("<form"))).not.toContain("hidden");
  expect(html).toMatch(/<form[^>]* action="\/pakshi\/forms\/enquiries"[^>]* method="post"/iu);
  expect(html).toMatch(
    /<input[^>]*type="hidden"[^>]*name="pakshi\.question-revision"[^>]*value="r1"/u,
  );
  expect(html).toMatch(/Your phone(?:<!-- -->)? <input[^>]*type="tel"/u);
  expect(html.indexOf("Your phone")).toBeLessThan(html.indexOf("<button>Send"));
  expect(calls).toMatchObject([{ call: "forms.questions", input: { forms: ["enquiries"] } }]);

  const sent = await (await open("/?sent=enquiries", asBrowser)).text();
  // The Runtime sends a browser without JavaScript to this place in the page.
  expect(html).toContain('<form id="form-enquiries"');
  expect(sent).toContain(
    '<div id="form-enquiries"><div class="card"><p>Thank you.</p></div></div>',
  );
  expect(sent).not.toContain("<form");

  thanks = "We have it.\n\nOpen until six,\nand on Saturday.";
  expect(await (await open("/?sent=enquiries", asBrowser)).text()).toContain(
    '<div class="card"><p>We have it.</p><p>Open until six,<br/>and on Saturday.</p></div>',
  );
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
