import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { controlClass, Field, TextField } from "../components/field.tsx";
import { Picture } from "../fields/files.tsx";
import { readImage } from "../fields/values.ts";
import { useSite } from "../shell/site.ts";
import type { Seo } from "./draft.ts";

interface SharingProps {
  seo: Seo;
  /** What people see where staff wrote nothing. */
  fallback: Seo;
  /** Gets how to make it from what is there by then. */
  onChange: (change: (now: Seo) => Seo) => void;
  readOnly: boolean;
}

/** How the page looks in search results and when somebody sends its link to a friend. */
export function Sharing({
  language,
  languages,
  ...texts
}: SharingProps & {
  language: string;
  /** Chooses the language, if nothing else asks for it. */ languages: ReactNode;
}) {
  const { t } = useTranslation();
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="border-line mt-12 border-t pt-8">
      <h2 id={heading} className="text-lg">
        {t("sharing.title")}
      </h2>
      <p className="text-muted-foreground mt-1 mb-5 max-w-[60ch] text-pretty">
        {t("sharing.help")}
      </p>
      {languages}
      <SharingTexts key={language} {...texts} />
    </section>
  );
}

function SharingTexts({ seo, fallback, onChange, readOnly }: SharingProps) {
  const { t } = useTranslation();
  const { address } = useSite();
  const [isOpen, setIsOpen] = useState(
    () => seo.title !== null || seo.description !== null || seo.image !== null,
  );
  const image = readImage(seo.image ?? fallback.image ?? null);
  const title = seo.title ?? fallback.title ?? "";
  const description = seo.description ?? fallback.description ?? "";
  const set = (change: Partial<Seo>) => onChange((now) => ({ ...now, ...change }));
  return (
    <>
      <figure
        aria-label={t("sharing.preview")}
        className="ring-line max-w-md overflow-hidden rounded-xl ring-1"
      >
        {image && <img src={image.url} alt="" className="aspect-[1.91] w-full object-cover" />}
        <figcaption className="bg-wash px-4 py-3">
          <p className="text-muted-foreground text-sm">{new URL(address).host}</p>
          <p className="mt-0.5 line-clamp-2 font-semibold">{title || t("common.untitled")}</p>
          <p className="text-muted-foreground mt-0.5 line-clamp-2 text-sm">{description}</p>
        </figcaption>
      </figure>
      {isOpen ? (
        <div className="mt-6 grid grid-cols-1 gap-6">
          <TextField
            label={t("sharing.heading")}
            tag={t("fields.optional")}
            placeholder={fallback.title ?? ""}
            value={seo.title ?? ""}
            readOnly={readOnly}
            onChange={({ target }) => set({ title: target.value || null })}
          />
          <Field label={t("sharing.description")} tag={t("fields.optional")}>
            {(control) => (
              <textarea
                {...control}
                rows={2}
                placeholder={fallback.description ?? ""}
                value={seo.description ?? ""}
                readOnly={readOnly}
                onChange={({ target }) => set({ description: target.value || null })}
                className={`${controlClass} field-sizing-content h-auto min-h-18 py-2.5 lg:h-auto`}
              />
            )}
          </Field>
          <div className="grid gap-1.5">
            <p className="font-medium">{t("sharing.picture")}</p>
            <Picture
              image={readImage(seo.image)}
              readOnly={readOnly}
              onChange={(change) =>
                onChange((now) => {
                  const image = change(readImage(now.image));
                  return { ...now, image: image && { $image: { ...image } } };
                })
              }
            />
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <Button onClick={() => setIsOpen(true)}>{t("sharing.change")}</Button>
        </div>
      )}
    </>
  );
}
