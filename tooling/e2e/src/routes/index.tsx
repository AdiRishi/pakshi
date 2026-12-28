import { createFileRoute, Link } from "@tanstack/react-router";
import { Form, Image, previewField } from "pakshi/react";

import { openHomepage } from "../school";

export const Route = createFileRoute("/")({ loader: () => openHomepage(), component: Homepage });

function Homepage() {
  const { homepage, news, menu } = Route.useLoaderData();
  return (
    <main lang={homepage.language}>
      <nav aria-label="Main">
        <ul>
          {menu.map(({ label, url, items }) => (
            <li key={label}>
              {url === null ? label : <a href={url}>{label}</a>}
              <ul>
                {items.map((item) => (
                  <li key={item.url}>
                    <a href={item.url}>{item.label}</a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </nav>
      <h1 {...previewField(homepage, "headline")}>{homepage.headline}</h1>
      {homepage.banners.map((banner) => (
        <div key={banner.id}>
          {banner.type === "visit" && <p>{banner.note}</p>}
          <a href="/visit" {...previewField(homepage, "banners", banner, "caption")}>
            {banner.caption}
          </a>
        </div>
      ))}
      <p>{homepage.welcome}</p>
      {homepage.photo && <Image image={homepage.photo} />}
      <ul>
        {homepage.openingHours.map(({ id, day, hours }) => (
          <li key={id}>
            {day}: {hours}
          </li>
        ))}
      </ul>
      <h2>News</h2>
      <ul>
        {news.map(({ id, slug, title }) => (
          <li key={id}>
            <Link to="/news/$slug" params={{ slug }}>
              {title}
            </Link>
          </li>
        ))}
      </ul>
      <h2>Ask us something</h2>
      <Form to="enquiries" button={<button>Send</button>} thanks="Thank you!">
        <label>
          Your name <input name="name" required />
        </label>
        <label>
          Your email <input name="email" type="email" required />
        </label>
        <label>
          Your message <textarea name="message" required />
        </label>
      </Form>
    </main>
  );
}
