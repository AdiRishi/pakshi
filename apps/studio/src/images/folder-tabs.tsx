import clsx from "clsx";
import { useTranslation } from "react-i18next";

import { folderLabel } from "./folders.ts";

interface FolderTabsProps {
  folders: readonly string[];
  /** Undefined shows every folder, and an empty string shows images outside any folder. */
  value: string | undefined;
  onChange: (folder: string | undefined) => void;
}

export function FolderTabs({ folders, value, onChange }: FolderTabsProps) {
  const { t } = useTranslation();
  // Moving the last image out of a folder removes it from the list while it is still selected.
  const names = value && !folders.includes(value) ? [...folders, value] : folders;
  if (!names.length && value === undefined) return null;
  const tabs = [undefined, ...names, ""];
  return (
    <fieldset
      aria-label={t("images.folders")}
      className="border-line flex min-w-0 gap-5 overflow-x-auto border-b"
    >
      {tabs.map((folder) => (
        <button
          key={folder ?? "all"}
          type="button"
          aria-pressed={folder === value}
          onClick={() => onChange(folder)}
          className={clsx(
            "h-10 shrink-0 border-b-2 whitespace-nowrap -outline-offset-2 transition-colors duration-150",
            folder === value
              ? "border-mint-ink text-ink font-medium"
              : "text-muted hover:text-ink border-transparent",
          )}
        >
          {folder === undefined
            ? t("images.allFolders")
            : folder
              ? folderLabel(folder)
              : t("images.noFolder")}
        </button>
      ))}
    </fieldset>
  );
}
