import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  merchantId:
    "L'identifiant de marchand (id_merchant) que mIPS a envoyé à l'ouverture de votre compte.",
  entityId: "L'identifiant d'entité (id_entity) du même message.",
  operatorId: "L'identifiant d'opérateur (id_operator) du même message.",
  operatorPassword: "Le mot de passe de l'opérateur (operator_password) du même message.",
  username: "Le nom d'utilisateur pour l'API (Basic Auth) du même message.",
  password: "Le mot de passe pour l'API (Basic Auth) du même message.",
  salt: "Le sel (salt) pour les avis de paiement (IMN) du même message.",
  cipherKey: "La clé de chiffrement (cipher key) pour les avis de paiement (IMN) du même message.",
  currencies:
    "Les codes à trois lettres des devises acceptées par votre compte mIPS, séparés par des virgules. Utilisez uniquement des devises à deux décimales, comme MUR et EUR.",
});
