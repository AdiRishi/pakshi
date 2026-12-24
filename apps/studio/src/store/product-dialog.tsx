import type { CommerceOverview as Overview, Product } from "@pakshi/staff";
import { imageTypes } from "@repo/fields/site";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { controlClass, Field, TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { ImagePicker } from "../images/picker.tsx";
import { useOpens } from "../shell/entries.ts";
import { maxName, newId } from "./catalogue.ts";
import { useEdits, useSave, type Input } from "./data.ts";
import { ImagesField } from "./images-field.tsx";

interface ProductDialogProps {
  overview: Overview;
  /** Missing for a new product. */
  product: Product | undefined;
  onClose: () => void;
  onSaved?: (id: string) => void;
}

export function ProductDialog({ overview, product, onClose, onSaved }: ProductDialogProps) {
  const { t } = useTranslation();
  const hasLibrary = useOpens()("/files");
  const [picking, setPicking] = useState(false);
  const save = useSave({
    operation: "saveProduct",
    send: (input: Input<"saveProduct">, idempotencyKey) =>
      api.commerce("saveProduct", { ...input, idempotencyKey }),
    done: t("store.product.saved"),
    onSaved: ({ id }) => {
      onClose();
      onSaved?.(id);
    },
  });
  const { fields, revision, edit, checked, check } = useEdits(
    {
      fields: {
        title: product?.title ?? "",
        description: product?.description ?? "",
        categories: product?.categories ?? [],
        images: product?.images ?? [],
        active: product?.active ?? true,
      },
      revision: product?.revision ?? null,
    },
    save.conflicted,
  );
  const title = fields.title.trim();

  function submit() {
    check();
    if (!title) return;
    save.mutate({
      ...fields,
      title,
      // A colleague may have deleted one that this product was in.
      categories: fields.categories.filter((chosen) =>
        overview.categories.some(({ id }) => id === chosen),
      ),
      id: product?.id ?? newId(title, overview.products),
      revision,
    });
  }

  return (
    <FormDialog
      title={t(product ? "store.product.edit" : "store.product.add")}
      action={t(product ? "store.save" : "store.product.create")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={submit}
      // Outside the form, or the picker's own upload form would also save the product.
      after={
        picking && (
          <ImagePicker
            title={t("content.chooseImage")}
            field={t("store.product.images")}
            accept={imageTypes}
            private={false}
            chosen={fields.images}
            onPick={(id) => edit({ images: [...new Set([...fields.images, id])] })}
            onClose={() => setPicking(false)}
          />
        )
      }
    >
      <TextField
        label={t("store.product.title")}
        value={fields.title}
        maxLength={maxName}
        autoComplete="off"
        onChange={({ target }) => edit({ title: target.value })}
        error={checked && !title ? t("store.product.titleRequired") : undefined}
      />
      <Field label={t("store.product.description")} tag={t("common.optional")}>
        {(control) => (
          <textarea
            {...control}
            dir="auto"
            rows={4}
            maxLength={8000}
            value={fields.description}
            onChange={({ target }) => edit({ description: target.value })}
            className={`${controlClass} field-sizing-content h-auto max-h-64 min-h-24 py-2 lg:h-auto`}
          />
        )}
      </Field>
      {hasLibrary && (
        <ImagesField
          value={fields.images}
          onChange={(images) => edit({ images })}
          onAdd={() => setPicking(true)}
        />
      )}
      {overview.categories.length > 0 && (
        <fieldset className="grid gap-2.5">
          <legend className="mb-1.5 font-medium">{t("store.sections.categories")}</legend>
          {overview.categories.map(({ id, title }) => (
            <Checkbox
              key={id}
              label={title}
              checked={fields.categories.includes(id)}
              onChange={(on) =>
                edit({
                  categories: on
                    ? [...fields.categories, id]
                    : fields.categories.filter((other) => other !== id),
                })
              }
            />
          ))}
        </fieldset>
      )}
      <Checkbox
        label={t("store.product.active")}
        help={t("store.product.activeHelp")}
        checked={fields.active}
        onChange={(active) => edit({ active })}
      />
    </FormDialog>
  );
}
