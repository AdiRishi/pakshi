import type { ModulePermission } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { readLabel } from "../i18n/index.ts";
import { useSession } from "../session.ts";

/** Explains a permission in the reader's language. */
export function usePermissionText() {
  const { t } = useTranslation();
  const { available } = useSession();
  const find = (permission: string) => available.find(({ id }) => id === permission);
  return (permission: string) => {
    const { label = permission, help, includes = [] } = find(permission) ?? {};
    // One that belongs to a module that this site doesn't have gives nothing.
    const included = includes.flatMap((id) => {
      const other = find(id);
      return other ? [readLabel(other.label)] : [];
    });
    const notes = [
      ...(help ? [readLabel(help)] : []),
      ...(included.length ? [t("team.includes", { permissions: included.join(", ") })] : []),
    ];
    return { label: readLabel(label), ...(notes.length > 0 && { help: notes.join(" ") }) };
  };
}

/** Some permissions are useless without another, so these move together. */
function toggle(
  value: readonly string[],
  { id, needs }: ModulePermission,
  on: boolean,
  available: readonly ModulePermission[],
) {
  if (on) return [...new Set([...value, ...(needs ? [needs] : []), id])];
  const useless = available.flatMap((other) => (other.needs === id ? [other.id] : []));
  return value.filter((permission) => permission !== id && !useless.includes(permission));
}

interface PermissionFieldsProps {
  value: readonly string[];
  onChange: (value: string[]) => void;
  error: string | undefined;
}

export function PermissionFields({ value, onChange, error }: PermissionFieldsProps) {
  const { t } = useTranslation();
  const session = useSession();
  const describe = usePermissionText();
  const { available } = session;
  const limited = available.some(({ id }) => !can(session, id));
  return (
    <fieldset>
      <legend className="font-medium">{t("team.access")}</legend>
      {limited && <p className="text-muted mt-1">{t("team.notYours")}</p>}
      <div className="mt-3 grid gap-3.5">
        {available.map((permission) => (
          <Checkbox
            key={permission.id}
            {...describe(permission.id)}
            checked={value.includes(permission.id)}
            disabled={!can(session, permission.id)}
            onChange={(on) => onChange(toggle(value, permission, on, available))}
          />
        ))}
      </div>
      {error && (
        <p role="alert" className="text-danger mt-3">
          {error}
        </p>
      )}
    </fieldset>
  );
}
