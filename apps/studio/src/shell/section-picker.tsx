import { useLocation, useNavigate } from "@tanstack/react-router";

import { Select } from "../components/select.tsx";
import { readLabel } from "../i18n/index.ts";
import { groupAt, placeAt, useEntries } from "./entries.ts";

/** Switches sections on a phone, where the sidebar's list is hidden. */
export function SectionPicker() {
  const navigate = useNavigate();
  const entries = useEntries();
  const pathname = useLocation({ select: (location) => location.pathname });
  const group = groupAt(entries, pathname);
  if (!group) return null;
  return (
    <div className="lg:hidden">
      <Select
        aria-label={readLabel(group.label)}
        value={placeAt(entries, pathname)?.address}
        onChange={({ target }) => {
          navigate({ to: target.value }).catch(reportError);
        }}
      >
        {group.entries.map(({ address, label }) => (
          <option key={address} value={address}>
            {readLabel(label)}
          </option>
        ))}
      </Select>
    </div>
  );
}
