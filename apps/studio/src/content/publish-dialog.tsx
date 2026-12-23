import type { Change, ContentDraft } from "@pakshi/staff";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { useLanguageName } from "../i18n/index.ts";
import { FieldChanges } from "./changes.tsx";
import { changedFields } from "./entries.ts";
import { DateField } from "./fields.tsx";
import { decode, type Inputs } from "./inputs.ts";
import { isTooLate, type EntryEditor, type Step } from "./use-entry-editor.ts";

interface PublishDialogProps {
  editor: EntryEditor;
  title: string;
  locale: string;
  multilingual: boolean;
  /** The same entry in the site's other languages. */
  siblings: readonly ContentDraft[];
  onClose: () => void;
  onStep: (step: Step) => Promise<Change>;
}

export function PublishDialog(props: PublishDialogProps) {
  const { t } = useTranslation();
  const languageName = useLanguageName();
  const { editor, title, locale, multilingual, siblings, onClose, onStep } = props;
  const { draft, inputs } = editor;
  const scheduledAt = draft?.scheduledAt ?? null;
  const [when, setWhen] = useState<"now" | "later">(scheduledAt === null ? "now" : "later");
  const [at, setAt] = useState(scheduledAt === null ? "" : new Date(scheduledAt).toISOString());
  const [wrong, setWrong] = useState(false);
  const busy = editor.doing === "publish" || editor.doing === "schedule";
  const live = draft?.live ? decodeLive(draft.live.data, inputs) : undefined;

  async function submit() {
    if (when === "now") {
      await onStep({ kind: "publish" });
      return;
    }
    const time = Date.parse(at);
    if (!(time > Date.now())) {
      setWrong(true);
      return;
    }
    setWrong(isTooLate(await onStep({ kind: "schedule", at: time })));
  }

  return (
    <Dialog
      open
      size="large"
      onClose={onClose}
      title={t(multilingual ? "content.publish.titleIn" : "content.publish.title", {
        entry: title,
        language: languageName(locale),
      })}
      description={t(live ? "content.publish.help" : "content.publish.firstHelp")}
    >
      <div className="mt-4 grid gap-4">
        {live && (
          <div className="max-h-[40dvh] overflow-y-auto overscroll-contain rounded-xl">
            <FieldChanges from={live} to={inputs} locale={locale} />
          </div>
        )}
        <SharedEffects inputs={inputs} siblings={siblings} />
        <div className="sm:max-w-72">
          <Segments
            label={t("content.publish.when")}
            value={when}
            onChange={setWhen}
            options={[
              { value: "now", label: t("content.publish.now") },
              { value: "later", label: t("content.publish.later") },
            ]}
          />
        </div>
        {when === "later" && (
          <>
            <DateField
              label={t("content.publish.date")}
              value={at}
              error={wrong ? t("content.publish.dateWrong") : undefined}
              onChange={(next) => {
                setAt(next);
                setWrong(false);
              }}
            />
            <p className="text-muted text-pretty">{t("content.publish.laterHelp")}</p>
          </>
        )}
      </div>
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          pending={busy}
          onClick={() => {
            // The editor reports failures itself.
            submit().catch(onClose);
          }}
        >
          {t(when === "now" ? "content.publish.action" : "content.publish.schedule")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function decodeLive(data: Parameters<typeof decode>[1], inputs: Inputs) {
  return decode(
    Object.fromEntries(Object.entries(inputs).map(([name, { field }]) => [name, field])),
    data,
  );
}

/** Shared fields reach every language that is already live, so say which ones before it happens. */
function SharedEffects({
  inputs,
  siblings,
}: {
  inputs: Inputs;
  siblings: readonly ContentDraft[];
}) {
  const { t, i18n } = useTranslation();
  const languageName = useLanguageName();
  const list = new Intl.ListFormat(i18n.language);
  const affected = siblings.filter(
    ({ live }) =>
      live &&
      changedFields(decodeLive(live.data, inputs), inputs).some(
        (name) => !inputs[name]?.field.localized,
      ),
  );
  const scheduled = siblings.filter(({ scheduledAt }) => scheduledAt !== null);
  if (!affected.length && !scheduled.length) return null;
  const names = (drafts: readonly ContentDraft[]) =>
    list.format(drafts.map(({ locale }) => languageName(locale)));
  return (
    <div className="bg-beak-wash grid gap-1 rounded-xl p-4 text-pretty">
      {affected.length > 0 && (
        <p>{t("content.publish.sharedEffect", { languages: names(affected) })}</p>
      )}
      {scheduled.length > 0 && (
        <p>{t("content.publish.scheduleEffect", { languages: names(scheduled) })}</p>
      )}
    </div>
  );
}
