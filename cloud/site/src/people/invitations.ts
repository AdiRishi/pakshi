import { site } from "../site";

type Account = NonNullable<Awaited<ReturnType<typeof site.system.accounts.get>>>;

/** What an account says as long as whoever it is for hasn't opened this website since. */
export const invitation = (by: string | null) => ({
  hasArrived: true,
  invitedAt: site.now(),
  invitedBy: by,
});

/** Whether somebody is still expected, and hasn't seen this website with their account yet. */
export const isExpected = ({ hasArrived, invitedAt }: Pick<Account, "hasArrived" | "invitedAt">) =>
  !hasArrived || invitedAt !== null;

/** Since when somebody is expected, or `null` for whoever has been here. */
export const describeInvitation = ({
  invitedAt,
  invitedBy,
}: Pick<Account, "invitedAt" | "invitedBy">) => invitedAt && { at: invitedAt, by: invitedBy };
