import { LinkList, Notice } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { setupQuery } from "./data.ts";
import { words } from "./words.ts";

/** What keeps the letters of this site from going out, each with where somebody puts it right. */
export function useMissing() {
  const text = useWords(words);
  const { data } = useQuery(setupQuery);
  if (!data) return [];
  const { service, address } = data;
  return [
    ...(service.state === "ready"
      ? []
      : [
          {
            id: "service",
            label:
              service.state === "missing"
                ? text.noService(service.title)
                : text.waitsForService(service.title),
            detail:
              service.state === "missing"
                ? text.noServiceWhy(service.title)
                : text.waitsForServiceWhy,
            link: <Link to="/settings/connections" />,
          },
        ]),
    ...(address.trim()
      ? []
      : [
          {
            id: "address",
            label: text.noAddress,
            detail: text.noAddressWhy,
            link: <Link to="/settings/letters" />,
          },
        ]),
  ];
}

/** Says before somebody writes that the letter couldn't go out. Writing works all the same. */
export function NotReady() {
  const text = useWords(words);
  const missing = useMissing();
  const canChange = useCan()("settings.edit");
  if (!missing.length) return null;
  return (
    <div className="mb-6 max-w-3xl">
      <Notice tone="waiting" title={text.notYet}>
        {canChange ? (
          <LinkList label={text.notYet} rows={missing} />
        ) : (
          <ul>
            {missing.map(({ id, label }) => (
              <li key={id}>{label}</li>
            ))}
          </ul>
        )}
      </Notice>
    </div>
  );
}
