import { fieldIn, startOf } from "@repo/definition";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { api, meQuery } from "../api.ts";
import { useSite, type Collection } from "../shell/site.ts";
import { entryQuery, refreshLists } from "./data.ts";
import { Draft, type Opened, partsIn } from "./draft.ts";

interface Editing {
  collection: Collection;
  id: string;
  opened: Opened | undefined;
  /** The address says that nobody has saved it yet. */
  isNew: boolean;
}

/** An entry while this page is open. It saves by itself, also when somebody leaves the page. */
export function useDraft({ collection, id, opened, isNew }: Editing) {
  const { languages } = useSite();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { name, fields } = collection;
  const [draft] = useState(
    () =>
      new Draft(
        {
          open: () => api.call("content.open", { collection: name, id }),
          save: (input) => api.call("content.save_draft", { collection: name, id, ...input }),
          fields,
          start: Object.fromEntries(
            Object.entries(fields).flatMap(([field, definition]) =>
              languages.flatMap((language) =>
                Object.entries(
                  partsIn(fields, field, language, startOf(fieldIn(definition, language))),
                ),
              ),
            ),
          ),
          firstLanguage: languages[0],
          onSaved: () => {
            refreshLists(client).catch(reportError);
            client
              .invalidateQueries({ queryKey: entryQuery(name, id).queryKey })
              .catch(reportError);
          },
        },
        opened ?? null,
      ),
  );
  const snapshot = useSyncExternalStore(draft.subscribe, draft.read);

  useEffect(() => {
    if (opened) draft.receive(opened);
  }, [draft, opened]);

  useEffect(() => {
    // A phone can throw a page away as soon as it is out of sight.
    const save = () => {
      if (document.visibilityState === "hidden") draft.save().catch(reportError);
    };
    document.addEventListener("visibilitychange", save);
    return () => {
      document.removeEventListener("visibilitychange", save);
      draft.stop();
    };
  }, [draft]);

  const saveAgain = useEffectEvent(() => {
    if (draft.read().error) draft.save().catch(reportError);
  });
  const isSignedIn = Boolean(useQuery(meQuery).data);
  useEffect(() => {
    if (isSignedIn) saveAgain();
  }, [isSignedIn]);
  useEffect(() => {
    const online = () => saveAgain();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, []);

  const isSaved = snapshot.state !== null;
  useEffect(() => {
    if (!isNew || !isSaved) return;
    navigate({
      to: "/content/$collection/$id",
      params: { collection: name, id },
      search: ({ language }) => ({ language }),
      replace: true,
      ignoreBlocker: true,
    }).catch(reportError);
  }, [isNew, isSaved, navigate, name, id]);

  return { draft, ...snapshot };
}
