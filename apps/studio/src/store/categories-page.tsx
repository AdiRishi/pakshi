import type { Category, CommerceOverview as Overview } from "@pakshi/staff";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Empty } from "../components/states.tsx";
import { ArrangeList } from "./arrange.tsx";
import { maxName, newId } from "./catalogue.ts";
import { useEdits, useSave, type Input } from "./data.ts";
import { StorePage } from "./store-page.tsx";

type Opened = { kind: "edit"; id?: string } | { kind: "delete"; id: string };

export function CategoriesPage() {
  const { t } = useTranslation();
  const [opened, setOpened] = useState<Opened>();
  const close = () => setOpened(undefined);
  return (
    <StorePage
      section="categories"
      action={() => (
        <Button
          variant="primary"
          icon={<Plus aria-hidden />}
          onClick={() => setOpened({ kind: "edit" })}
        >
          {t("store.category.add")}
        </Button>
      )}
    >
      {(overview) => {
        const { categories } = overview;
        const chosen = categories.find(({ id }) => id === opened?.id);
        return (
          <>
            {categories.length ? (
              <div className="mt-4 px-5 lg:px-8">
                <p className="text-muted mb-2 text-pretty">{t("store.category.help")}</p>
                <ArrangeList
                  kind="categories"
                  items={categories}
                  action={({ id, title }) => (
                    <>
                      <IconButton
                        label={t("store.category.rename", { title })}
                        onClick={() => setOpened({ kind: "edit", id })}
                      >
                        <Pencil aria-hidden />
                      </IconButton>
                      <IconButton
                        label={t("store.category.deleteNamed", { title })}
                        onClick={() => setOpened({ kind: "delete", id })}
                      >
                        <Trash2 aria-hidden />
                      </IconButton>
                    </>
                  )}
                />
              </div>
            ) : (
              <Empty title={t("store.category.none")} help={t("store.category.noneHelp")} />
            )}
            {opened?.kind === "edit" && (
              <CategoryDialog overview={overview} category={chosen} onClose={close} />
            )}
            {opened?.kind === "delete" && chosen && (
              <DeleteDialog category={chosen} onClose={close} />
            )}
          </>
        );
      }}
    </StorePage>
  );
}

interface CategoryDialogProps {
  overview: Overview;
  /** Missing for a new category. */
  category: Category | undefined;
  onClose: () => void;
}

function CategoryDialog({ overview, category, onClose }: CategoryDialogProps) {
  const { t } = useTranslation();
  const save = useSave({
    operation: "saveCategory",
    send: (input: Input<"saveCategory">, idempotencyKey) =>
      api.commerce("saveCategory", { ...input, idempotencyKey }),
    done: t("store.category.saved"),
    onSaved: onClose,
  });
  const { fields, revision, edit, checked, check } = useEdits(
    { fields: { title: category?.title ?? "" }, revision: category?.revision ?? null },
    save.conflicted,
  );
  const title = fields.title.trim();
  return (
    <FormDialog
      title={category ? t("store.category.edit") : t("store.category.add")}
      action={t(category ? "store.save" : "store.category.add")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={() => {
        check();
        if (title)
          save.mutate({ id: category?.id ?? newId(title, overview.categories), title, revision });
      }}
    >
      <TextField
        label={t("store.category.title")}
        value={fields.title}
        maxLength={maxName}
        autoComplete="off"
        onChange={({ target }) => edit({ title: target.value })}
        error={checked && !title ? t("store.category.titleRequired") : undefined}
      />
    </FormDialog>
  );
}

function DeleteDialog({ category, onClose }: { category: Category; onClose: () => void }) {
  const { t } = useTranslation();
  const { id, title, revision } = category;
  const remove = useSave({
    operation: "deleteCategory",
    send: (input: Input<"deleteCategory">, idempotencyKey) =>
      api.commerce("deleteCategory", { ...input, idempotencyKey }),
    done: t("store.category.deleted"),
    onSaved: onClose,
  });
  return (
    <ConfirmDialog
      danger
      title={t("store.category.deleteTitle", { title })}
      description={t("store.category.deleteHelp")}
      action={t("store.category.delete")}
      pending={remove.isPending}
      problem={remove.problem}
      onCancel={onClose}
      onConfirm={() => remove.mutate({ id, revision })}
      // The button that opened this goes with the category.
      finalFocus={() => remove.data?.status !== "saved" || document.getElementById("content")}
    />
  );
}
