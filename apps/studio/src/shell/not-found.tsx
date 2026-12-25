import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { buttonClass } from "../components/button.tsx";
import { Page } from "../layout/page.tsx";

/** For an address that leads nowhere, and for one that this person's role doesn't include. */
export function NotFound() {
  const { t } = useTranslation("start");
  return (
    <Page title={t("error.notFound")} note={t("error.notFoundHelp")}>
      <Link to="/" className={buttonClass()}>
        {t("error.toStart")}
      </Link>
    </Page>
  );
}
