import { LinkList, Loaded, Mark, Page } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useWords } from "../../i18n/words.ts";
import { useBackToSettings } from "../back.tsx";
import { words as settingsWords } from "../words.ts";
import { type Receiver, receiversQuery } from "./data.ts";
import { words } from "./words.ts";

/** The services that the site tells what happens, and whether that works. */
export function AppsPage() {
  const text = useWords(words);
  const { apps } = useWords(settingsWords).pages;
  const query = useQuery(receiversQuery);
  return (
    <Page title={apps} back={useBackToSettings()}>
      <div className="grid max-w-3xl gap-5">
        <p className="text-pretty">{text.why}</p>
        <Loaded from={query}>
          {(receivers) => (
            <LinkList
              label={apps}
              rows={receivers.map((receiver) => ({
                id: receiver.name,
                label: receiver.name,
                detail: receiver.events.join(", ") || text.byCode,
                end: <StateOf receiver={receiver} />,
                link: <Link to="/settings/apps/$name" params={{ name: receiver.name }} />,
              }))}
            />
          )}
        </Loaded>
      </div>
    </Page>
  );
}

function StateOf({ receiver: { hasAddress, isOff, failed, waiting } }: { receiver: Receiver }) {
  const text = useWords(words);
  if (!hasAddress) return <Mark tone="waiting">{text.noAddress}</Mark>;
  if (isOff) return <Mark tone="bad">{text.off}</Mark>;
  if (failed) return <Mark tone="bad">{text.hasFailed(failed)}</Mark>;
  if (waiting) return <Mark tone="waiting">{text.waiting(waiting)}</Mark>;
  return <Mark tone="good">{text.works}</Mark>;
}
