import type { ContentDraft, Deletion } from "@pakshi/staff";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { useLanguageName, useLocale } from "../i18n/index.ts";
import { useConfig } from "./data.ts";
import { collectionLabel } from "./entries.ts";
import type { EntryEditor } from "./use-entry-editor.ts";

interface DeleteDialogProps {
  editor: EntryEditor;
  /** The version staff had in front of them when they opened this. */
  draft: ContentDraft;
  title: string;
  onDeleted: () => void;
  onClose: () => void;
}

/** The site names no more entries than this. */
const mostNamed = 10;

type Refusal = Exclude<Deletion, { status: "deleted" | "missing" }>;

export function DeleteDialog({ editor, draft, title, onDeleted, onClose }: DeleteDialogProps) {
  const { t } = useTranslation();
  const [subject] = useState(draft);
  const [refusal, setRefusal] = useState<Refusal>();

  async function remove() {
    const result = await editor.remove(subject);
    if (result.status === "deleted" || result.status === "missing") onDeleted();
    else setRefusal(result);
  }

  return (
    <Dialog
      open
      modal="alert"
      onClose={onClose}
      title={t(refusal ? "content.delete.refused" : "content.delete.title", { entry: title })}
      description={refusal ? undefined : t("content.delete.help")}
    >
      {refusal && <Reason refusal={refusal} />}
      <DialogActions>
        <Button onClick={onClose}>{t(refusal ? "common.close" : "common.cancel")}</Button>
        {!refusal && (
          <Button
            variant="danger"
            pending={editor.removing}
            onClick={() => {
              // The editor reports failures itself.
              remove().catch(onClose);
            }}
          >
            {t("content.delete.action")}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function Reason({ refusal }: { refusal: Refusal }) {
  const { t } = useTranslation();
  const uiLocale = useLocale();
  const config = useConfig();
  const languageName = useLanguageName();
  switch (refusal.status) {
    case "conflict":
      return <p className="text-muted text-pretty">{t("content.superseded")}</p>;
    case "live":
      return (
        <p className="text-muted text-pretty">
          {config.locales.length > 1
            ? t("content.delete.liveIn", {
                languages: new Intl.ListFormat(uiLocale).format(refusal.locales.map(languageName)),
              })
            : t("content.delete.live")}
        </p>
      );
    case "referenced":
      return (
        <>
          <p className="text-muted text-pretty">{t("content.delete.referenced")}</p>
          <ul className="mt-3 max-h-[40dvh] overflow-y-auto">
            {refusal.by.map(({ collection, id, title }) => (
              <li key={id} className="border-line border-b py-2 last:border-0">
                <Link
                  to="/content/$collection/$entry"
                  params={{ collection, entry: id }}
                  target="_blank"
                  className="decoration-control hover:decoration-ink underline underline-offset-4"
                >
                  {title || t("content.untitled")}
                </Link>
                <span className="text-muted ml-2">{collectionLabel(config, collection)}</span>
              </li>
            ))}
          </ul>
          {refusal.by.length >= mostNamed && (
            <p className="text-muted mt-3">{t("content.delete.more")}</p>
          )}
        </>
      );
  }
}
