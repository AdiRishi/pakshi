import type { Fields, Revision } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { can, teamQuery } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format.ts";
import { useSession } from "../session.ts";
import { FieldChanges } from "./changes.tsx";
import { historyQuery } from "./data.ts";
import { fieldLabel } from "./entries.ts";
import { useProblemText } from "./field-frame.tsx";
import { decode, readRejections, sameInputs } from "./inputs.ts";
import type { EntryEditor } from "./use-entry-editor.ts";

interface HistoryDialogProps {
  editor: EntryEditor;
  collection: string;
  id: string;
  fields: Fields;
  locale: string;
  onRestore: (revision: string) => void;
  onClose: () => void;
}

export function HistoryDialog(props: HistoryDialogProps) {
  const { t } = useTranslation();
  const { editor, collection, id, fields, locale, onRestore, onClose } = props;
  const history = useQuery(historyQuery(collection, id, locale));
  const [open, setOpen] = useState<string>();

  return (
    <Dialog
      open
      size="large"
      onClose={onClose}
      title={t("content.history.title")}
      description={t("content.history.help")}
    >
      {history.isPending && <Loading rows={4} />}
      {history.isError && !history.data && (
        <LoadFailed error={history.error} retry={() => history.refetch()} />
      )}
      <ol className="mt-4 -mr-2 max-h-[55dvh] overflow-y-auto overscroll-contain pr-2">
        {history.data?.map((revision) => (
          <Version
            key={revision.id}
            revision={revision}
            editor={editor}
            fields={fields}
            locale={locale}
            expanded={revision.id === open}
            onToggle={() => setOpen(revision.id === open ? undefined : revision.id)}
            onRestore={() => onRestore(revision.id)}
          />
        ))}
      </ol>
      <DialogActions>
        <Button onClick={onClose}>{t("common.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}

function useActorName() {
  const { t } = useTranslation();
  const session = useSession();
  const { data: team } = useQuery({ ...teamQuery, enabled: can(session, "team.manage") });
  return (actor: string) => {
    if (actor === session.id) return t("content.history.you");
    if (actor === "site") return t("content.history.site");
    return team?.members.find(({ id }) => id === actor)?.name ?? t("content.history.colleague");
  };
}

interface VersionProps {
  revision: Revision;
  editor: EntryEditor;
  fields: Fields;
  locale: string;
  expanded: boolean;
  onToggle: () => void;
  onRestore: () => void;
}

function Version({
  revision,
  editor,
  fields,
  locale,
  expanded,
  onToggle,
  onRestore,
}: VersionProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const session = useSession();
  const actorName = useActorName();
  const explain = useProblemText();
  const { id, action, actor, createdAt, data, problems } = revision;
  const inputs = decode(fields, data);
  const current = sameInputs(inputs, editor.inputs);

  return (
    <li className="border-line border-b last:border-0">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={`version-${id}`}
        onClick={onToggle}
        className="hover:bg-mist flex w-full flex-wrap items-baseline gap-x-3 rounded-lg px-3 py-3 text-left transition-colors duration-150"
      >
        <span className="font-medium">{t(`content.history.action.${action}`)}</span>
        <span className="text-muted flex-1">{actorName(actor)}</span>
        <time dateTime={new Date(createdAt).toISOString()} className="text-muted tabular-nums">
          {formatMoment(createdAt, clock, "medium")}
        </time>
      </button>
      {expanded && (
        <div id={`version-${id}`} className="grid gap-3 px-3 pb-4">
          {problems && (
            <div className="text-beak-ink">
              <p className="text-pretty">{t("content.history.unfit")}</p>
              <ul className="mt-1 list-disc pl-5">
                {[...readRejections(problems)].map(([path, problem]) => {
                  const [name = path, ...inside] = path.split(".");
                  const field = fields[name];
                  return (
                    <li key={path}>
                      {fieldLabel(name, field)}:{" "}
                      {explain("content", problem, inside.length ? undefined : field)}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {current ? (
            <p className="text-muted">{t("content.history.same")}</p>
          ) : (
            <>
              <p className="text-muted">{t("content.history.compare")}</p>
              <FieldChanges from={editor.inputs} to={inputs} locale={locale} />
              {can(session, "content.edit") && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button pending={editor.doing === "restore"} onClick={onRestore}>
                    {t("content.history.restore")}
                  </Button>
                  {editor.dirty && (
                    <p className="text-beak-ink min-w-0 flex-1 text-pretty">
                      {t("content.history.unsaved")}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}
