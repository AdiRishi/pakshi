import { useQueries } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { imageQuery } from "../images/data.ts";
import { Thumbnail } from "../images/photo.tsx";

interface ImagesFieldProps {
  value: readonly string[];
  onChange: (images: string[]) => void;
  onAdd: () => void;
}

/** The images of a product, for staff to put in order. */
export function ImagesField({ value, onChange, onAdd }: ImagesFieldProps) {
  const { t } = useTranslation();
  const add = useRef<HTMLDivElement>(null);
  const files = useQueries({ queries: value.map(imageQuery) });
  const items = value.map((key, index) => {
    const file = files[index]?.data;
    return { key, file, name: file?.name ?? t("content.image") };
  });
  return (
    <fieldset className="grid min-w-0 gap-1.5">
      <legend className="mb-1.5 font-medium">{t("store.product.images")}</legend>
      <p className="text-muted text-pretty">{t("store.product.imagesHelp")}</p>
      {items.length > 0 && (
        <div className="-ml-2.5">
          <SortableList
            items={items}
            nameOf={({ name }) => name}
            disabled={false}
            onChange={(next) => onChange(next.map(({ key }) => key))}
          >
            {({ key, file, name }) => (
              <SortableRow
                key={key}
                id={key}
                name={name}
                disabled={false}
                summary={
                  <>
                    <Thumbnail id={key} className="size-12" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{name}</span>
                      {file && (
                        <span
                          className={file.alt ? "text-muted block truncate" : "text-beak-ink block"}
                        >
                          {file.alt || t("images.noAlt")}
                        </span>
                      )}
                      {file === null && (
                        <span className="text-beak-ink block">{t("content.missingImage")}</span>
                      )}
                    </span>
                  </>
                }
                action={
                  <IconButton
                    label={t("content.removeReference", { entry: name })}
                    onClick={() => {
                      onChange(value.filter((id) => id !== key));
                      add.current?.querySelector("button")?.focus();
                    }}
                  >
                    <X aria-hidden />
                  </IconButton>
                }
              />
            )}
          </SortableList>
        </div>
      )}
      <div ref={add}>
        <Button icon={<Plus aria-hidden />} onClick={onAdd}>
          {t("store.product.addImage")}
        </Button>
      </div>
    </fieldset>
  );
}
