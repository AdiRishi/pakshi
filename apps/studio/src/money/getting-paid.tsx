import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { buttonClass } from "../components/button.tsx";
import { Notice } from "../components/states.tsx";
import { useMayOpen } from "../shell/menu.tsx";
import { isBroken, providersQuery } from "./data.ts";

/** Above the payments, when nobody can really pay. */
export function CannotPay() {
  const { t, i18n } = useTranslation();
  const mayOpen = useMayOpen();
  const { data = [] } = useQuery(providersQuery);
  const broken = data.filter(isBroken);
  const isTest = data.length > 0 && data.every(({ state }) => state === "test");
  if (!broken.length && !isTest) return null;
  const provider = new Intl.ListFormat(i18n.language).format(broken.map(({ title }) => title));
  return (
    <div className="mb-8">
      <Notice
        tone="attention"
        action={
          mayOpen("/settings/payments") && (
            <Link to="/settings/payments" className={buttonClass()}>
              {t("gettingPaid.see")}
            </Link>
          )
        }
      >
        {isTest ? t("gettingPaid.onlyTest") : t("gettingPaid.cannotPay", { provider })}
      </Notice>
    </div>
  );
}
