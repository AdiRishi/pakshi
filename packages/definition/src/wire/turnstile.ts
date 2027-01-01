import type { SiteDefinition } from "../site/site.ts";
import { sha256 } from "../values/secrets.ts";
import { formInputs } from "./form-inputs.ts";
import { signInPage } from "./pages.ts";

export const formProtected = (
  site: Pick<SiteDefinition, "turnstile" | "collections">,
  name: string,
) => site.collections[name]?.turnstile ?? site.turnstile ?? false;

export const emailAction = "email_code";
export const turnstileAction = async (kind: "form" | "action", name: string) =>
  (await sha256(kind + ":" + name)).slice(0, 32);

export function challengeToken(form: FormData | null) {
  const tokens = form?.getAll(formInputs.turnstile);
  return tokens?.length === 1 && typeof tokens[0] === "string" ? tokens[0] : "";
}

export function protectedOperations(site: SiteDefinition) {
  const forms = Object.keys(site.collections).filter(
    (name) => site.collections[name]?.made === "form" && formProtected(site, name),
  );
  const email =
    site.turnstile && site.accounts?.signInWith.includes("email")
      ? [site.pages.signIn ?? signInPage, signInPage]
      : [];
  return [...new Set([...forms, ...(site.turnstileActions ?? []), ...email])];
}

export const frenchVerificationLabels = new Map([
  ["turnstile.email.verified", "Codes par e-mail · vérification réussie"],
  ["turnstile.email.rejected", "Codes par e-mail · vérification refusée"],
  ["turnstile.email.expired", "Codes par e-mail · jeton expiré ou réutilisé"],
  ["turnstile.email.unavailable", "Codes par e-mail · vérification indisponible"],
  ["turnstile.email.limited", "Codes par e-mail · limite atteinte"],
  ["turnstile.form.verified", "Formulaires publics · vérification réussie"],
  ["turnstile.form.rejected", "Formulaires publics · vérification refusée"],
  ["turnstile.form.expired", "Formulaires publics · jeton expiré ou réutilisé"],
  ["turnstile.form.unavailable", "Formulaires publics · vérification indisponible"],
  ["turnstile.form.limited", "Formulaires publics · limite atteinte"],
  ["turnstile.action.verified", "Actions · vérification réussie"],
  ["turnstile.action.rejected", "Actions · vérification refusée"],
  ["turnstile.action.expired", "Actions · jeton expiré ou réutilisé"],
  ["turnstile.action.unavailable", "Actions · vérification indisponible"],
  ["turnstile.action.limited", "Actions · limite atteinte"],
]);
