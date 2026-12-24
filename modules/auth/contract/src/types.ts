/** The words of a sign-in email. `{code}` and `{minutes}` are replaced when it is sent. */
export type CodeEmail = {
  readonly subject: string;
  readonly text: `${string}{code}${string}`;
};

export type AuthOptions = {
  /** Sign-in emails by language tag, such as `fr`. English is built in and used for the rest. */
  readonly codeEmails?: Readonly<Record<string, CodeEmail>>;
};

export interface SiteUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
}

/** One visitor's account. After it was deleted, only its ID is known. */
export type VisitorChoice = { readonly email: string } | { readonly id: string };

/** One visitor, or everyone after the environment's module secret was lost. */
export type TwoStepChoice = VisitorChoice | { readonly everyone: true };
