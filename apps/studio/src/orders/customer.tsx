import type { OrderContact } from "@pakshi/staff";
import clsx from "clsx";
import { User } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CopyButton } from "../components/copy-button.tsx";

/** Whom to write to about a sale. */
export function Customer({ contact }: { contact: OrderContact }) {
  const { t } = useTranslation();
  const { name, email, phone } = contact;
  const link = "decoration-ink/30 hover:decoration-ink underline underline-offset-4";
  return (
    <section>
      <h2 className="flex items-center gap-2 text-base">
        <User aria-hidden className="text-muted size-4" />
        {t("orders.customer")}
      </h2>
      {name && <p className="mt-1 wrap-anywhere">{name}</p>}
      <p className="flex items-center gap-1">
        <a href={`mailto:${email}`} className={clsx("min-w-0 wrap-anywhere", link)}>
          {email}
        </a>
        <CopyButton text={email} label={t("orders.copyEmail")} />
      </p>
      {phone && (
        <p className="flex items-center gap-1">
          <a href={`tel:${phone}`} className={clsx("min-w-0 wrap-anywhere tabular-nums", link)}>
            {phone}
          </a>
          <CopyButton text={phone} label={t("orders.copyPhone")} />
        </p>
      )}
    </section>
  );
}
