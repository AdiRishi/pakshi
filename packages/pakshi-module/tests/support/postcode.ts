import { defineTaxProvider } from "@pakshi/module";

const receipts = new Map<string, string>();

export const postcode = defineTaxProvider({
  id: "postcode",
  title: "Postcode Tax",
  secrets: { POSTCODE_KEY: "Use the key for the shop." },
  async check(keys) {
    return keys.POSTCODE_KEY === "sample" && Object.keys(keys).length === 1 ? "test" : "refused";
  },
  recording: {
    async record({ operation, quote, number }, keys) {
      if (keys.POSTCODE_KEY !== "sample") throw new Error("Wrong key");
      const reference = `${quote}/${number}`;
      receipts.set(operation, reference);
      return { reference };
    },
    async reverse({ operation, sale, lines }) {
      const reference = `${sale}/${lines[0]?.gross}`;
      receipts.set(operation, reference);
      return { reference };
    },
    async lookup({ operation }) {
      const reference = receipts.get(operation);
      return reference ? { reference } : { absent: true };
    },
  },
  async calculate({ currency, to, lines }) {
    const london = to.postcode === "SW1A 1AA";
    const total = london ? 2000 : 1000;
    const ppm = london ? 200_000 : 90_909;
    return {
      currency,
      reference: to.postcode,
      total,
      lines: lines.toReversed().map(({ id, value, isGoods }) => ({
        id,
        taxes: [{ name: "VAT", base: value, ppm, of: ppm, amount: isGoods ? total : 0 }],
        noTax: null,
      })),
    };
  },
});
