import type { ComponentProps } from "react";

import { Select } from "../components/select.tsx";
import { regionKey, regionName, type Region } from "./catalogue.ts";

type RegionSelectProps<Choice extends Region> = Omit<
  ComponentProps<typeof Select>,
  "value" | "onChange"
> & {
  regions: readonly Choice[];
  value: Choice;
  onChange: (region: Choice) => void;
};

export function RegionSelect<Choice extends Region>({
  regions,
  value,
  onChange,
  ...props
}: RegionSelectProps<Choice>) {
  return (
    <Select
      {...props}
      value={regionKey(value)}
      onChange={({ target }) => {
        const next = regions.find((region) => regionKey(region) === target.value);
        if (next) onChange(next);
      }}
    >
      {regions.map((region) => (
        <option key={regionKey(region)} value={regionKey(region)}>
          {regionName(region)}
        </option>
      ))}
    </Select>
  );
}
