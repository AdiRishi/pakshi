import { createFileRoute, Link } from "@tanstack/react-router";
import { Form, Image } from "pakshi/react";

import { openHomepage } from "../school";

export const Route = createFileRoute("/")({ loader: () => openHomepage(), component: Homepage });

function Homepage() {
  const { homepage, news } = Route.useLoaderData();
  return (
    <main>
      <h1>{homepage.headline}</h1>
      <p>{homepage.welcome}</p>
      {homepage.photo && <Image image={homepage.photo} />}
      <ul>
        {homepage.openingHours?.map(({ id, day, hours }) => (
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
      <Form to="enquiries" button={<button>Send</button>} thanks={<p>Thank you!</p>}>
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
