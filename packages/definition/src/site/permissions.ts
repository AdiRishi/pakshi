/** The parts of Studio's work. A role is a list of them. */
export const areas = ["content", "records", "money", "team", "settings"] as const;
export type Area = (typeof areas)[number];

/**
 * What a button of the site can ask of whoever presses it. "refunds" is what Pakshi's own refund
 * asks: "money", and a code from their authenticator app.
 */
export const permissions = [...areas, "refunds"] as const;
export type Permission = (typeof permissions)[number];

/** What one member of staff may do at this moment. */
export interface StaffRights {
  readonly areas: readonly Area[];
  readonly hasAuthenticator: boolean;
  /** They signed in with a code from it, and not only with a password. */
  readonly passedSecondStep: boolean;
}
