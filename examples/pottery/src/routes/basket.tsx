import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm, Image } from "pakshi/react";

import { checkOut, openBasket, putBack } from "../basket";

export const Route = createFileRoute("/basket")({
  loader: () => openBasket(),
  head: () => ({ meta: [{ title: "Basket, Slake" }, { name: "robots", content: "noindex" }] }),
  component: Basket,
});

function Basket() {
  const { lines, total, problems, delivery } = Route.useLoaderData();
  const ready = lines.length > 0 && problems.length === 0;
  return (
    <main className="basket">
      <h1>{lines.length > 0 ? "Your basket" : "Your basket is empty"}</h1>
      <ul className="chosen">
        {lines.map((line) => (
          <li key={line.id}>
            {line.image && (
              <Image
                image={line.image}
                sizes="12rem"
                style={{ viewTransitionName: `piece-${line.slug}` }}
              />
            )}
            <div>
              <h2>
                {line.slug ? (
                  <Link to="/pieces/$slug" params={{ slug: line.slug }}>
                    {line.title}
                  </Link>
                ) : (
                  line.title
                )}
                <span>{line.total.text}</span>
              </h2>
              <ActionForm action={putBack} values={{ lineId: line.id }}>
                {(form) => (
                  <>
                    <button className="plain" disabled={form.pending}>
                      Put the {line.title.toLowerCase()} back
                    </button>
                    {form.refused && <p role="alert">{form.refused.message}</p>}
                  </>
                )}
              </ActionForm>
            </div>
            <p>{line.flaw}</p>
          </li>
        ))}
      </ul>
      <div className="summary">
        {problems.map((problem) => (
          <p role="alert" key={problem}>
            {problem}
          </p>
        ))}
        {ready && (
          <>
            <p className="price">Before post {total.text}</p>
            <p>There is only one of each. We hold yours once you check out.</p>
            <ActionForm action={checkOut}>
              {(form) => (
                <>
                  <button className="button" disabled={form.pending}>
                    Check out
                  </button>
                  {form.refused && <p role="alert">{form.refused.message}</p>}
                </>
              )}
            </ActionForm>
            <p>{delivery}</p>
          </>
        )}
        <p>
          <Link to="/">Back to the shelf</Link>
        </p>
      </div>
    </main>
  );
}
