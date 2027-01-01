import { translation } from "@repo/definition/texts";

const en = {
  "job.recordTax": "The tax service could not confirm a sale or credit",
  "home.taxPending": "{provider} has unconfirmed sales or credits",
  "home.taxPendingWhy":
    "Check the original service and its keys. The shop will try again automatically.",
  "home.noCalculator": "The tax calculator for {place} is unavailable",
  "home.noCalculatorWhy":
    "Check that the calculator is installed and has its keys, or choose another one.",
  "did.taxes.set_provider": "Changed the tax calculator",
  "tax.changed": "The calculator changed. Check the current choice and try again.",
  "tax.provider": "Choose a calculator installed on this site.",
  "did.taxes.delete_rate": "Took away the tax rate {thing}",
  "did.taxes.save_rate": "Wrote the tax rate {thing}",
  "home.noRate": "The shop has no tax rate for {place}",
  "home.noRateWhy":
    "It collects tax there, and nobody has said how much. So buyers there can't order until you write the rate.",
  "log.cheaper": "For cheap pieces",
  "log.place": "Place",
  "log.rate": "Rate",
  "log.startsOn": "From",
  "tax.day": "Choose the day from which the rate counts.",
  "tax.exempt": "No tax",
  "tax.gone": "This rate isn't there any more.",
  "tax.kind.books": "Printed books",
  "tax.kind.childrens_clothes": "Clothes and shoes for children under 11",
  "tax.kind.clothes": "Clothes",
  "tax.kind.delivery": "Delivery",
  "tax.kind.shoes": "Shoes",
  "tax.kind.usual": "Most goods",
  "tax.kindIsUsed":
    "Products in the shop are of the kind “{kind}”. Give them another kind first, or write another rate.",
  "tax.kindUnknown":
    "There is no kind of goods “{kind}”. Write one of these words, or leave it empty for what most goods are: {kinds}.",
  "tax.name": "Give the tax a name, such as VAT.",
  "tax.percent": "A rate is between 0 and 100 percent, with at most four decimals.",
  "tax.place": "Choose a country, and one of its regions if the rate is only for that.",
  "tax.upTo": "Enter a positive price limit in a currency used by one of the shop’s markets.",
} as const;

const fr = translation<typeof en>()({
  "job.recordTax": "Le service fiscal n’a pas pu confirmer une vente ou un avoir",
  "home.taxPending": "{provider} a des ventes ou des avoirs en attente de confirmation",
  "home.taxPendingWhy":
    "Vérifiez le service d’origine et ses clés. La boutique réessaiera automatiquement.",
  "home.noCalculator": "Le calculateur de taxes pour {place} est indisponible",
  "home.noCalculatorWhy":
    "Vérifiez que le calculateur est installé et dispose de ses clés, ou choisissez-en un autre.",
  "did.taxes.set_provider": "A changé le calculateur de taxes",
  "tax.changed": "Le calculateur a changé. Vérifiez le choix actuel et réessayez.",
  "tax.provider": "Choisissez un calculateur installé sur ce site.",
  "did.taxes.delete_rate": "A retiré le taux de taxe {thing}",
  "did.taxes.save_rate": "A écrit le taux de taxe {thing}",
  "home.noRate": "La boutique n'a pas de taux de taxe pour ce lieu : {place}",
  "home.noRateWhy":
    "Elle y collecte la taxe, et personne n'a indiqué combien. Les acheteurs ne peuvent donc pas y commander tant que vous n'avez pas écrit le taux.",
  "log.cheaper": "Pour les pièces peu chères",
  "log.place": "Lieu",
  "log.rate": "Taux",
  "log.startsOn": "À partir du",
  "tax.day": "Choisissez le jour à partir duquel le taux s'applique.",
  "tax.exempt": "Sans taxe",
  "tax.gone": "Ce taux n'existe plus.",
  "tax.kind.books": "Livres imprimés",
  "tax.kind.childrens_clothes": "Vêtements et chaussures pour les moins de 11 ans",
  "tax.kind.clothes": "Vêtements",
  "tax.kind.delivery": "Livraison",
  "tax.kind.shoes": "Chaussures",
  "tax.kind.usual": "La plupart des articles",
  "tax.kindIsUsed":
    "Des articles de la boutique sont du type « {kind} ». Donnez-leur d'abord un autre type, ou écrivez un autre taux.",
  "tax.kindUnknown":
    "Il n'y a pas de type d'article « {kind} ». Écrivez un de ces mots, ou laissez vide pour la plupart des articles : {kinds}.",
  "tax.name": "Donnez un nom à la taxe, par exemple TVA.",
  "tax.percent": "Un taux est entre 0 et 100 pour cent, avec quatre décimales au plus.",
  "tax.place": "Choisissez un pays, et une de ses régions si le taux ne vaut que pour elle.",
  "tax.upTo": "Indiquez un plafond positif dans la devise d’un marché de la boutique.",
});

export const taxes = { en, fr };
