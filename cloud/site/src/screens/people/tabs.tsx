import { PageTabs } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../../words";
import { words } from "./words";

export function PeopleTabs() {
  const text = useWords(words);
  return (
    <PageTabs
      label={text.people}
      links={[
        { label: text.people, link: <Link to="/people" activeOptions={{ exact: true }} /> },
        { label: text.teams, link: <Link to="/people/teams" /> },
        { label: text.removed, link: <Link to="/people/removed" /> },
      ]}
    />
  );
}
