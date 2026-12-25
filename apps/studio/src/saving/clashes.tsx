import type { FieldDefinition } from "@repo/definition";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { useDescribe, type Titles } from "../fields/describe.ts";
import type { Values } from "../fields/values.ts";

interface ClashesProps {
  /** Whoever saved in between. */
  by: string | null;
  clashes: readonly { key: string; label: string; field: FieldDefinition }[];
  mine: Values;
  theirs: Values;
  titles: Titles;
  onChoose: (key: string, whose: "mine" | "theirs") => void;
}

/** Two people changed the same thing. Everything else is kept from both, and this one is a choice. */
export function Clashes({ by, clashes, mine, theirs, titles, onChoose }: ClashesProps) {
  const { t } = useTranslation();
  const describe = useDescribe();
  const other = by ?? t("saving.colleague");
  return (
    <section role="alert" className="bg-beak-wash mb-8 rounded-xl p-4 sm:p-5">
      <h2 className="text-beak-ink text-lg">{t("saving.clashTitle", { name: other })}</h2>
      <p className="mt-1 text-pretty">{t("saving.clashHelp")}</p>
      <ul className="mt-4 grid gap-4">
        {clashes.map(({ key, label, field }) => (
          <li key={key}>
            <h3 className="mb-2 font-medium">{label}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {(["mine", "theirs"] as const).map((whose) => (
                <div key={whose} className="bg-paper grid content-between gap-3 rounded-lg p-3.5">
                  <div>
                    <p className="text-muted-foreground text-sm">
                      {whose === "mine" ? t("saving.yours") : t("saving.theirs", { name: other })}
                    </p>
                    <p className="mt-0.5 line-clamp-6 wrap-anywhere whitespace-pre-line">
                      {describe(field, (whose === "mine" ? mine : theirs)[key], titles) ||
                        t("fields.nothing")}
                    </p>
                  </div>
                  <div>
                    <Button onClick={() => onChoose(key, whose)}>
                      {t(whose === "mine" ? "saving.keepYours" : "saving.useTheirs")}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
