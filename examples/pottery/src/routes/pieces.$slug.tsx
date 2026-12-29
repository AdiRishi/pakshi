import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm, Image, RichText } from "pakshi/react";

import { addToBasket, openPiece } from "../pages";

export const Route = createFileRoute("/pieces/$slug")({
  loader: ({ params }) => openPiece(params),
  component: Piece,
});

function Piece() {
  const { piece, delivery, inBasket } = Route.useLoaderData();
  const [main, ...others] = piece.images;
  return (
    <main className="piece">
      <div className="standing">
        {main && (
          <Image
            image={main}
            sizes="(min-width: 62rem) 45vw, 90vw"
            priority
            style={{ viewTransitionName: `piece-${piece.slug}` }}
          />
        )}
      </div>
      <div className="board" />
      <div className="facts">
        <h1>{piece.title}</h1>
        <p className="price">{piece.from.text}</p>
        <RichText value={piece.description} />
        {piece.size && <p>{piece.size}</p>}
        <section className="flaw">
          <h2 className="tape">
            <span>What is wrong with it</span>
          </h2>
          {piece.flawPicture && (
            <Image image={piece.flawPicture} sizes="(min-width: 40rem) 16rem, 90vw" />
          )}
          <p>{piece.flaw}</p>
        </section>
        {others.length > 0 && (
          <div className="others">
            {others.map((image) => (
              <Image key={image.url} image={image} sizes="(min-width: 62rem) 20vw, 45vw" />
            ))}
          </div>
        )}
      </div>
      <div className="buy">
        {inBasket ? (
          <Link className="button" to="/basket">
            It is in your basket
          </Link>
        ) : (
          piece.variants.map((variant) => (
            <ActionForm key={variant.id} action={addToBasket} values={{ variantId: variant.id }}>
              {(form) => (
                <>
                  {variant.inStock ? (
                    <button className="button" disabled={form.pending}>
                      {[
                        "Add to basket",
                        ...Object.values(variant.options),
                        variant.price.text,
                      ].join(", ")}
                    </button>
                  ) : (
                    <p>
                      <strong>Taken.</strong> This piece has sold or is on hold for checkout. If you
                      started checking out, we may still be holding it for you. Unpaid pieces return
                      to the shelf when the hold ends.
                    </p>
                  )}
                  {form.refused && <p role="alert">{form.refused.message}</p>}
                </>
              )}
            </ActionForm>
          ))
        )}
      </div>
      <p className="floor">{delivery}</p>
    </main>
  );
}
