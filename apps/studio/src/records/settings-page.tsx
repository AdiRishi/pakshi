import { Loaded } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { ask } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { wayOf } from "../lists/way.ts";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useCollection } from "../shell/site.ts";
import { Questions, questionsOf } from "./questions-form.tsx";
import { SettingsForm } from "./settings-form.tsx";
import { words } from "./words.ts";

/** Who hears about a form, what it says to visitors, and what staff ask in it. */
export function FormSettings() {
  const { collection: name } = getRouteApi("/studio/records/$collection/settings").useParams();
  const collection = useCollection(name);
  const text = useWords(words);
  const canSet = useCan()("settings.edit") && collection?.made === "form";
  const canAsk = collection?.can.changeQuestions === true;
  const settings = useQuery({
    ...ask("forms.settings", { collection: name }),
    enabled: canSet,
  });
  const questions = useQuery({ ...questionsOf(name), enabled: canAsk });
  if (!collection || !(canSet || canAsk)) return <NotFound />;
  return (
    <Page
      title={text.settingsOf(collection.label)}
      back={{
        label: collection.label,
        link: (
          <Link
            to="/records/$collection"
            params={{ collection: name }}
            search={wayOf(name)?.address ?? {}}
          />
        ),
      }}
      saving={{
        submit: text.publish,
        done: text.published,
        needsPerson: { kind: "publish", consequence: text.publishWhy },
      }}
    >
      <div className="grid max-w-2xl gap-10">
        {canSet && (
          <Loaded from={settings}>
            {(saved) => <SettingsForm collection={name} saved={saved} />}
          </Loaded>
        )}
        {canAsk && (
          <Loaded from={questions}>
            {(saved) => <Questions collection={collection} saved={saved} />}
          </Loaded>
        )}
      </div>
    </Page>
  );
}
