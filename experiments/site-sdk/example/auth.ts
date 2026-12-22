declare const accountId: unique symbol
export type UserId = string & { readonly [accountId]: "user" }
export type SignedInUser = { readonly id: UserId }

export type Auth = {
  requireUser(): Promise<SignedInUser>
}
