import { Minus, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconButton } from "../../components/button.tsx";

interface CounterProps {
  name: string;
  value: number;
  most: number;
  onChange: (value: number) => void;
}

/** A small number that is quicker to press than to type. */
export function Counter({ name, value, most, onChange }: CounterProps) {
  const { t } = useTranslation();
  return (
    <fieldset aria-label={name} className="flex shrink-0 items-center gap-1">
      <IconButton
        label={t("takeBack.less", { name })}
        disabled={value === 0}
        focusableWhenDisabled
        onClick={() => onChange(Math.max(0, value - 1))}
      >
        <Minus aria-hidden />
      </IconButton>
      <output className="min-w-14 text-center">
        {t("takeBack.count", { count: value, most })}
      </output>
      <IconButton
        label={t("takeBack.more", { name })}
        disabled={value === most}
        focusableWhenDisabled
        onClick={() => onChange(Math.min(most, value + 1))}
      >
        <Plus aria-hidden />
      </IconButton>
    </fieldset>
  );
}
