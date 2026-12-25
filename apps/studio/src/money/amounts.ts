import { decimalsOf, readDecimal, wireMoney, type WireMoney } from "@repo/definition";
import { useTranslation } from "react-i18next";

/** How somebody types an amount: gives what a text says, and the text for an amount. */
export function useAmounts(currency: string) {
  const { i18n } = useTranslation();
  const decimals = decimalsOf(currency);
  const plain = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: decimals,
    useGrouping: false,
  });
  return {
    /** Undefined for a text that is no amount. */
    read: (text: string): WireMoney | undefined => {
      const units = readDecimal(text.replaceAll(/\p{Sc}/gu, ""), decimals)?.units;
      return units === undefined ? undefined : wireMoney(units, currency);
    },
    write: ({ $money: [minor] }: WireMoney) => plain.format(minor / 10 ** decimals),
  };
}
