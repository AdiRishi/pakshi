import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Select } from "../components/select.tsx";
import { useSession } from "../session.ts";
import { activitySections, type ActivitySection } from "./sections.ts";

/** Switches sections on a phone, where the sidebar's list is hidden. */
export function SectionPicker({ section }: { section: ActivitySection["label"] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const sections = activitySections(useSession());
  if (sections.length < 2) return null;
  return (
    <div className="lg:hidden">
      <Select
        aria-label={t("activity.section")}
        value={section}
        onChange={({ target }) => {
          const next = sections.find(({ label }) => label === target.value);
          if (next) navigate({ to: next.to }).catch(reportError);
        }}
      >
        {sections.map(({ label }) => (
          <option key={label} value={label}>
            {t(`activity.sections.${label}`)}
          </option>
        ))}
      </Select>
    </div>
  );
}
