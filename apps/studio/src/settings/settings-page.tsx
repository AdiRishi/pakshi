import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ask } from "../api.ts";
import { buttonClass } from "../components/button.tsx";
import { Loading } from "../components/states.tsx";
import { Page, Section } from "../layout/page.tsx";
import { useMe } from "../shell/me.ts";

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("menu.settings")} width="text">
      <Section
        title={t("settings.emails")}
        help={t("settings.emailsHelp")}
        actions={
          <Link to="/me" className={buttonClass()}>
            {t("settings.yourOwn")}
          </Link>
        }
      >
        <WhoGetsEmails />
      </Section>
    </Page>
  );
}

function WhoGetsEmails() {
  const { t } = useTranslation();
  const me = useMe();
  const team = useQuery(ask("staff.list", {}));
  if (team.isPending) return <Loading rows={2} />;
  if (!team.data) return null;
  const people = team.data.members.filter(({ getsEmails }) => getsEmails);
  if (!people.length) return <p>{t("settings.nobody")}</p>;
  return (
    <ul className="divide-line border-line divide-y border-y">
      {people.map(({ id, name, email }) => (
        <li key={id} className="flex flex-wrap justify-between gap-x-4 py-3">
          <span className="font-medium">
            {name}{" "}
            {id === me.id && (
              <span className="text-muted-foreground font-normal">{t("team.you")}</span>
            )}
          </span>
          <span className="text-muted-foreground">{email}</span>
        </li>
      ))}
    </ul>
  );
}
