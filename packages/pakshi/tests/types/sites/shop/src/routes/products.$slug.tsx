import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Image, RichText, Time, useAction } from "pakshi/react";
import { useState } from "react";

import { addToCart, openProduct } from "../shop";

export const Route = createFileRoute("/products/$slug")({
  loader: ({ params }) => openProduct(params),
  component: ProductPage,
});

function ProductPage() {
  const product = Route.useLoaderData();
  const navigate = useNavigate();
  const { run, pending, refused } = useAction(addToCart);
  async function add(id: string) {
    const { ok } = await run({ variantId: id });
    if (ok) await navigate({ to: "/cart" });
  }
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
      {product.variants.map(({ id, options, inStock, comesOn }) => (
        <label key={id}>
          <input
            type="radio"
            name="variant"
            checked={id === variantId}
            disabled={!inStock}
            onChange={() => choose(id)}
          />
          {Object.values(options).join(", ")}
          {comesOn && (
            <>
              {" "}
              Expected in stock on <Time value={comesOn} />.
            </>
          )}
          {!inStock && " (sold out)"}
        </label>
      ))}
      {variant ? (
        <button disabled={pending} onClick={() => void add(variant.id)}>
          Add for {variant.price.text}
        </button>
      ) : (
        <p>Sold out</p>
      )}
      {refused && <p role="alert">{refused.message}</p>}
    </main>
  );
}
