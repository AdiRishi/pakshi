import type { CommerceOverview as Overview, Product, Variant } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { Field, TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { Select } from "../components/select.tsx";
import { displayName } from "../format.ts";
import { maxName, newId, standardTax, taxClasses } from "./catalogue.ts";
import { useEdits, useSave, type Input } from "./data.ts";

interface VariantDialogProps {
  overview: Overview;
  product: Product;
  /** Missing for a new variant. */
  variant: Variant | undefined;
  onClose: () => void;
}

export function VariantDialog({ overview, product, variant, onClose }: VariantDialogProps) {
  const { t } = useTranslation();
  const save = useSave({
    operation: "saveVariant",
    send: (input: Input<"saveVariant">, idempotencyKey) =>
      api.commerce("saveVariant", { ...input, idempotencyKey }),
    done: t("store.variant.saved"),
    onSaved: onClose,
  });
  const { fields, revision, edit, checked, check } = useEdits(
    {
      fields: {
        title: variant?.title ?? "",
        sku: variant?.sku ?? "",
        kind: variant?.fulfilment.kind ?? "physical",
        resource: variant?.fulfilment.kind === "access" ? variant.fulfilment.resource : "",
        taxClass: variant?.taxClass ?? standardTax,
        active: variant?.active ?? true,
      },
      revision: variant?.revision ?? null,
    },
    save.conflicted,
  );
  const { kind, taxClass, active } = fields;
  const title = fields.title.trim();
  const sku = fields.sku.trim();
  const resource = fields.resource.trim();
  const taken = save.data?.status === "duplicate" ? t("store.variant.skuTaken") : undefined;

  function submit() {
    check();
    if (!title || (kind === "access" && !resource)) return;
    save.mutate({
      id: variant?.id ?? newId(`${product.id} ${title}`, overview.variants),
      productId: product.id,
      title,
      ...(sku && { sku }),
      active,
      taxClass,
      fulfilment: kind === "access" ? { kind, resource } : { kind },
      revision,
    });
  }

  return (
    <FormDialog
      title={t(variant ? "store.variant.edit" : "store.variant.add")}
      description={product.title}
      action={t(variant ? "store.save" : "store.variant.create")}
      pending={save.isPending}
      problem={save.problem ?? taken}
      onClose={onClose}
      onSubmit={submit}
    >
      <TextField
        label={t("store.variant.name")}
        help={t("store.variant.nameHelp")}
        value={fields.title}
        maxLength={maxName}
        autoComplete="off"
        onChange={({ target }) => edit({ title: target.value })}
        error={checked && !title ? t("store.variant.nameRequired") : undefined}
      />
      <TextField
        label={t("store.variant.sku")}
        help={t("store.variant.skuHelp")}
        value={fields.sku}
        maxLength={maxName}
        autoComplete="off"
        spellCheck={false}
        onChange={({ target }) => {
          save.reset();
          edit({ sku: target.value });
        }}
        error={taken}
      />
      <div className="grid gap-1.5">
        <p className="font-medium">{t("store.variant.kind")}</p>
        <Segments
          label={t("store.variant.kind")}
          value={kind}
          onChange={(next) => edit({ kind: next })}
          options={[
            { value: "physical", label: t("store.variant.physical") },
            { value: "access", label: t("store.variant.access") },
          ]}
        />
        <p className="text-muted text-pretty">
          {t(kind === "physical" ? "store.variant.physicalHelp" : "store.variant.accessHelp")}
        </p>
      </div>
      {kind === "access" && (
        <TextField
          label={t("store.variant.resource")}
          help={t("store.variant.resourceHelp")}
          value={fields.resource}
          maxLength={maxName}
          autoComplete="off"
          spellCheck={false}
          onChange={({ target }) => edit({ resource: target.value })}
          error={checked && !resource ? t("store.variant.resourceRequired") : undefined}
        />
      )}
      <Field label={t("store.variant.taxClass")} help={t("store.variant.taxClassHelp")}>
        {(control) => (
          <Select
            {...control}
            value={taxClass}
            onChange={({ target }) => edit({ taxClass: target.value })}
          >
            {taxClasses(overview).map((name) => (
              <option key={name} value={name}>
                {displayName(name)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Checkbox
        label={t("store.variant.active")}
        checked={active}
        onChange={(next) => edit({ active: next })}
      />
    </FormDialog>
  );
}
