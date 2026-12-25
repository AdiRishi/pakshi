import {
  labelOf,
  type Permission,
  permissionsIn,
  type SiteDefinition,
  withWhatComes,
} from "@repo/definition";
import { PermissionSchema } from "@repo/definition/schema";
import { Call, Database, type TextLanguage, type Words } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { ownerRole } from "../contract/role.ts";

export interface Role {
  readonly id: string;
  /** Words of Pakshi, or what the site or an owner wrote. */
  readonly label: Words | string;
  readonly help: Words | null;
  readonly can: readonly Permission[];
  /** What a release took from it, because the site no longer had it. */
  readonly lost?: readonly Permission[];
}

const owner: Omit<Role, "can"> = {
  id: ownerRole,
  label: { en: "Owner", fr: "Propriétaire" },
  help: {
    en: "Can do everything, also with the team and the settings.",
    fr: "Peut tout faire, aussi pour l'équipe et les réglages.",
  },
};

/** The roles that a site starts with, for what it has. An owner can change and delete them. */
function readyRoles(site: SiteDefinition): readonly Role[] {
  const all = [...permissionsIn(site).keys()];
  const ready: readonly Role[] = [
    {
      id: "manager",
      label: { en: "Manager", fr: "Responsable" },
      help: {
        en: "Runs the day. Can do everything except change the team and the settings.",
        fr: "Gère le quotidien. Peut tout faire, sauf modifier l'équipe et les réglages.",
      },
      can: all.filter((one) => one !== "settings.edit"),
    },
    {
      id: "packer",
      label: { en: "Packer", fr: "Préparation des commandes" },
      help: {
        en: "Packs and sends orders, and counts stock. Sees no money.",
        fr: "Prépare et envoie les commandes, et compte le stock. Ne voit aucun montant.",
      },
      can: ["orders.fulfil", "stock.edit"],
    },
    {
      id: "editor",
      label: { en: "Editor", fr: "Rédaction" },
      help: {
        en: "Writes and publishes. Sees no money.",
        fr: "Écrit et publie. Ne voit aucun montant.",
      },
      can: ["website.publish", "products.publish"],
    },
    {
      id: "writer",
      label: { en: "Writer", fr: "Rédaction de brouillons" },
      help: {
        en: "Writes drafts, and somebody else publishes them. Sees no money.",
        fr: "Écrit des brouillons, que quelqu'un d'autre publie. Ne voit aucun montant.",
      },
      can: ["website.edit", "products.edit"],
    },
    {
      id: "bookkeeper",
      label: { en: "Bookkeeper", fr: "Comptabilité" },
      help: {
        en: "Reads payments and orders, and changes nothing.",
        fr: "Consulte les paiements et les commandes, sans rien modifier.",
      },
      can: ["payments.read", "orders.read"],
    },
  ];
  const own = Object.entries(site.roles ?? {}).map(([id, { label, can }]): Role => ({
    id,
    label,
    help: null,
    can,
  }));
  // A bookkeeper of a site without payments would see orders that don't exist either.
  const known = new Set(all);
  const useful = ready.map((role) => ({ ...role, can: role.can.filter((one) => known.has(one)) }));
  return [...new Map([...useful, ...own].map((role) => [role.id, role])).values()].filter(
    ({ can }) => can.length,
  );
}

const Permissions = Schema.fromJsonString(Schema.Array(PermissionSchema));
const Stored = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /** `null` for a role of the site or of Pakshi that an owner deleted. */
  can: Schema.NullOr(Permissions),
  lost: Schema.NullOr(Permissions),
});

/** Every role by its ID, the owner's first. What an owner saved wins over what the site brings. */
export const readRoles = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Stored,
    execute: () => sql`SELECT id, label, can, lost FROM staff_roles ORDER BY label`,
  });
  const roles = new Map(readyRoles(definition).map((role) => [role.id, role]));
  for (const { id, label, can, lost } of yield* read())
    if (can) roles.set(id, { id, label, help: null, can, lost: lost ?? [] });
    else roles.delete(id);
  const all: Role = { ...owner, can: [...permissionsIn(definition).keys(), "staff.edit"] };
  return new Map([[ownerRole, all], ...roles]);
});

export const say = (words: Words | string, language: TextLanguage) =>
  Predicate.isString(words) ? words : words[language];

/** One of them, as others read it. A role that the site no longer brings can do nothing. */
export const nameRole = (
  roles: ReadonlyMap<string, Pick<Role, "label">>,
  id: string,
  language: TextLanguage,
) => ({ id, label: say(roles.get(id)?.label ?? id, language) });

/** What somebody with this role may do on the site as it is now. */
export const permissionsOfRole = Effect.fnUntraced(function* (
  roles: ReadonlyMap<string, Role>,
  id: string,
) {
  const can = roles.get(id)?.can ?? [];
  if (id === ownerRole) return can;
  return withWhatComes((yield* Call).release.definition, can);
});

const parts = new Map<string, Words>(
  Object.entries({
    "website.read": {
      en: "See the website with its drafts",
      fr: "Voir le site avec ses brouillons",
    },
    "website.edit": { en: "Write drafts", fr: "Écrire des brouillons" },
    "website.publish": { en: "Publish", fr: "Publier" },
    "people.read": { en: "See people", fr: "Voir les personnes" },
    "people.edit": {
      en: "Change and delete people, and give them access",
      fr: "Modifier et supprimer des personnes, et leur donner accès",
    },
    "payments.read": {
      en: "See amounts, payments and reports about money",
      fr: "Voir les montants, les paiements et les rapports d'argent",
    },
    "payments.record": {
      en: "Stop subscriptions, and mark problems with payments as solved",
      fr: "Arrêter des abonnements, et marquer des problèmes de paiement comme réglés",
    },
    "payments.refund": {
      en: "Give money back. Asks for the code from their phone each time.",
      fr: "Rembourser. Demande chaque fois le code de leur téléphone.",
    },
    "orders.read": { en: "See orders", fr: "Voir les commandes" },
    "orders.fulfil": { en: "Pack and send orders", fr: "Préparer et envoyer les commandes" },
    "orders.edit": {
      en: "Change orders, and take things back",
      fr: "Modifier les commandes, et reprendre des articles",
    },
    "products.read": { en: "See products", fr: "Voir les articles" },
    "products.edit": {
      en: "Write about products and add pictures",
      fr: "Décrire les articles et ajouter des photos",
    },
    "products.publish": {
      en: "Put products in the shop, and take them out",
      fr: "Mettre des articles en vente, et les retirer",
    },
    "prices.edit": {
      en: "Change prices and discount codes",
      fr: "Modifier les prix et les codes de réduction",
    },
    "stock.edit": { en: "Count stock", fr: "Compter le stock" },
    "settings.edit": { en: "Change settings", fr: "Modifier les réglages" },
  }),
);
const verbs = new Map<string, (label: string) => Words>(
  Object.entries({
    read: (label: string) => ({ en: `See ${label}`, fr: `Voir ${label}` }),
    edit: (label: string) => ({ en: `Change ${label}`, fr: `Modifier ${label}` }),
    publish: (label: string) => ({ en: `Publish ${label}`, fr: `Publier ${label}` }),
  }),
);

/** The sentence that an owner reads when they compose a role. */
export function describePermission(
  { collections, permissions = {} }: SiteDefinition,
  name: Permission,
): Words | string {
  const known = parts.get(name) ?? permissions[name];
  if (known !== undefined) return known;
  const [collection = "", verb = ""] = name.split(".");
  return verbs.get(verb)?.(labelOf(collection, collections[collection] ?? {})) ?? name;
}
