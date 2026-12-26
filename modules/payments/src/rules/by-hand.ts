/** Stands in place of a provider where a person took the money. The account is then the way it came. */
export const takenByHand = "by_hand";

export const ways = ["cash", "transfer", "other"] as const;
export type Way = (typeof ways)[number];

export const wayOf = ({
  provider,
  account,
}: {
  readonly provider: string;
  readonly account: string;
}): Way | null => (provider === takenByHand && ways.find((way) => way === account)) || null;
