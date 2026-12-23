import { useTranslation } from "react-i18next";

import { Mark, type Tone } from "../components/mark.tsx";
import type { SaleState } from "./catalogue.ts";

const tones: Record<SaleState, Tone> = {
  onSale: "good",
  soldOut: "attention",
  untaxed: "attention",
  unpriced: "off",
  hidden: "off",
};

export function SaleMark({ state }: { state: SaleState }) {
  const { t } = useTranslation();
  return <Mark tone={tones[state]}>{t(`store.state.${state}`)}</Mark>;
}
