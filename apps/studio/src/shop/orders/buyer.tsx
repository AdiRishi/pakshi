import { addressLines } from "@repo/definition/values";
import { Link } from "@tanstack/react-router";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/button.tsx";
import { CopyIcon } from "../../components/copy-button.tsx";
import { linkClass } from "../../fields/show.tsx";
import { useCan } from "../../shell/me.ts";
import { useSite } from "../../shell/site.ts";
import type { Order } from "../data.ts";
import { ChangeBuyer } from "./change-buyer.tsx";

/** Who gets it and where, to write on the parcel. */
export function Buyer({ order }: { order: Order }) {
  const { t, i18n } = useTranslation();
  const { accounts } = useSite();
  const can = useCan();
  const [isChanging, setIsChanging] = useState(false);
  const { buyer, address, phone, delivery, accountId, status } = order;
  const lines = [buyer.name, ...(address ? addressLines(address, i18n.language) : [])];
  return (
    <section aria-label={t("orders.who")} className="bg-wash grid gap-3 rounded-xl p-4">
      <div className="flex items-start justify-between gap-2">
        <address className="text-lg leading-snug not-italic select-all">
          {lines.map((line, index) => (
            <span key={index} className="block wrap-anywhere">
              {line}
            </span>
          ))}
        </address>
        {address && <CopyIcon text={lines.join("\n")} label={t("orders.copyAddress")} />}
      </div>
      <p>
        <span className="sr-only">{t("orders.delivery")}: </span>
        {delivery}
      </p>
      <p className="grid justify-items-start gap-1">
        <a href={`mailto:${buyer.email}`} className={linkClass}>
          {buyer.email}
        </a>
        {phone && (
          <a href={`tel:${phone}`} className={linkClass}>
            {phone}
          </a>
        )}
        {accounts && accountId !== null && (
          <Link to="/people/$id" params={{ id: accountId }} className={linkClass}>
            {t("orders.account")}
          </Link>
        )}
        <Link to="/shop/orders" search={{ q: buyer.email }} className={linkClass}>
          {t("orders.allOf", { name: buyer.name })}
        </Link>
      </p>
      {can("orders.edit") && (status === "paid" || status === "ready") && (
        <div>
          <Button icon={<Pencil aria-hidden />} onClick={() => setIsChanging(true)}>
            {t(address ? "orders.changeAddress" : "orders.changeBuyer")}
          </Button>
        </div>
      )}
      {isChanging && <ChangeBuyer order={order} onClose={() => setIsChanging(false)} />}
    </section>
  );
}
