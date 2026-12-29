import { createFileRoute, Link } from "@tanstack/react-router";
import { Image, previewField } from "pakshi/react";

import { openHome } from "../pages";
import tools from "../tools.webp";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const { home, pieces } = Route.useLoaderData();
  return (
    <main className="home">
      <div className="intro">
        <h1 {...previewField(home, "headline")}>{home.headline}</h1>
        <p {...previewField(home, "intro")}>{home.intro}</p>
        {pieces.length === 0 && <p>The shelf is empty. We are still packing the kiln.</p>}
      </div>
      <div className="shelf">
        <ul>
          {pieces.map((piece, index) => (
            <li key={piece.slug} className="bay" data-taken={piece.taken || undefined}>
              <div className="standing">
                {piece.image && (
                  <Image
                    image={piece.image}
                    sizes="(min-width: 78rem) 24vw, (min-width: 40rem) 45vw, 90vw"
                    priority={index === 0}
                    style={{ viewTransitionName: `piece-${piece.slug}` }}
                  />
                )}
              </div>
              <div className="board">
                <h2 className="tape">
                  <Link to="/pieces/$slug" params={{ slug: piece.slug }}>
                    {piece.title}
                  </Link>
                  <span>
                    {piece.inBasket ? "In your basket" : piece.taken ? "Taken" : piece.price}
                  </span>
                </h2>
              </div>
              <div className="under">
                {piece.flawPicture && <Image image={piece.flawPicture} sizes="7rem" />}
                <p>{piece.flaw}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="bay end">
          <div className="standing">
            <img src={tools} alt="" width="900" height="947" loading="lazy" />
          </div>
          <div className="board" />
          <div className="under">
            <p {...previewField(home, "delivery")}>{home.delivery}</p>
          </div>
        </div>
      </div>
    </main>
  );
}
