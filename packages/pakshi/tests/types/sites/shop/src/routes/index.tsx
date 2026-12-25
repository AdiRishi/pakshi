import { createFileRoute, Link } from "@tanstack/react-router";
import { Image } from "pakshi/react";

import { openHome } from "../shop";

export const Route = createFileRoute("/")({ loader: () => openHome(), component: Home });

function Home() {
  const { headline, products } = Route.useLoaderData();
  return (
    <main>
      <h1>{headline}</h1>
      {products.map((product) => (
        <Link key={product.id} to="/products/$slug" params={{ slug: product.slug }}>
          {product.images[0] && <Image image={product.images[0]} />}
          {product.title}, from {product.from.text}
        </Link>
      ))}
    </main>
  );
}
