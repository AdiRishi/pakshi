import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Image, RichText, seoHead } from "pakshi/react";
import { useState } from "react";

import { addToCart, openProduct } from "../shop";

export const Route = createFileRoute("/products/$slug")({
  loader: ({ params }) => openProduct({ data: params }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: ProductPage,
});

function ProductPage() {
  const product = Route.useLoaderData();
  const navigate = useNavigate();
  const [variantId, choose] = useState(product.variants.find(({ inStock }) => inStock)?.id);
  const variant = product.variants.find(({ id }) => id === variantId);
  return (
    <main>
      <h1>{product.title}</h1>
      {product.images.map((image) => (
        <Image key={image.url} image={image} />
      ))}
      <RichText value={product.description} />
      {product.care && <p>{product.care}</p>}
      {product.variants.map(({ id, options, inStock }) => (
        <label key={id}>
          <input
            type="radio"
            name="variant"
            checked={id === variantId}
            disabled={!inStock}
            onChange={() => choose(id)}
          />
          {Object.values(options).join(", ")}
          {!inStock && " (sold out)"}
        </label>
      ))}
      {variant ? (
        <form
          action={() =>
            addToCart({ data: { variantId: variant.id } }).then(() => navigate({ to: "/cart" }))
          }
        >
          <button>Add for {variant.price.text}</button>
        </form>
      ) : (
        <p>Sold out</p>
      )}
    </main>
  );
}
