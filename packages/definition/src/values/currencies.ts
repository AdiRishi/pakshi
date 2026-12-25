/**
 * How many decimals a currency has, wherever that isn't 2, from list one of ISO 4217:
 * https://www.six-group.com/en/products-services/financial-information/data-standards.html
 *
 * Stored amounts count in units of this size. The JavaScript engine has a list too, and that one
 * changes with its version, so an amount would become another one. The ariary of Madagascar has 2 in
 * ISO 4217, but its smaller coin is a fifth, and no provider takes one.
 */
const others = {
  0: "BIF CLP DJF GNF ISK JPY KMF KRW MGA PYG RWF UGX UYI VND VUV XAF XOF XPF",
  3: "BHD IQD JOD KWD LYD OMR TND",
  4: "CLF UYW",
};
const decimals = new Map(
  Object.entries(others).flatMap(([count, currencies]) =>
    currencies.split(" ").map((currency) => [currency, Number(count)] as const),
  ),
);

/** The number of decimals that amounts in this currency can have. */
export const decimalsOf = (currency: string) => decimals.get(currency) ?? 2;

/** An amount as people read it, such as "£25.00". */
export const moneyText = (minor: number, currency: string, language: string) =>
  new Intl.NumberFormat(language, {
    style: "currency",
    currency,
    maximumFractionDigits: decimalsOf(currency),
    // India writes ₹4,999, and nobody uses paise.
    trailingZeroDisplay: currency === "INR" ? "stripIfInteger" : "auto",
  }).format(minor / 10 ** decimalsOf(currency));
