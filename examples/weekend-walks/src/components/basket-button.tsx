import { useNavigate } from "@tanstack/react-router";

import { audioMessages } from "../audio-messages";
import { useBasket } from "../basket";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import type { CatalogueItem } from "../shop";
import { shopMessages } from "../shop-messages";
import { Button } from "./button";

/** Puts one of this item in the basket and opens it. */
export function BasketButton({ item, locale }: { item: CatalogueItem; locale: Locale }) {
  const t = shopMessages[locale];
  const navigate = useNavigate();
  const { shown, saving, save, retry } = useBasket();
  const basket = shown.status === "ready" ? shown.basket : null;
  const { id: variantId } = item;
  const held = basket?.lines.some((line) => line.variantId === variantId) ?? false;
  const problem =
    shown.status === "unavailable"
      ? t.basketUnavailable
      : saving === "refused"
        ? t.saveRefused
        : saving === "unanswered"
          ? t.saveUnanswered
          : null;

  async function add() {
    // A basket with an open payment can't change until the buyer cancels it there.
    const ready =
      held ||
      basket?.acceptedQuoteId ||
      (await save((contents) => ({
        ...contents,
        lines: [...contents.lines, { variantId, quantity: 1 }],
      })));
    if (ready) await navigate({ to: "/$locale/basket", params: { locale } });
  }

  return (
    <>
      <Button
        type="button"
        disabled={shown.status !== "ready"}
        pending={saving === "pending"}
        className="w-full"
        onClick={() => {
          if (saving === "unanswered") retry();
          else add().catch(reportError);
        }}
      >
        {saving === "unanswered"
          ? t.retrySave
          : held
            ? t.basket
            : audioMessages[locale].addFor(formatMoney(item.unitPrice, locale))}
      </Button>
      {problem && (
        <p role="alert" className="mt-3 font-medium text-red-800">
          {problem}
        </p>
      )}
    </>
  );
}
