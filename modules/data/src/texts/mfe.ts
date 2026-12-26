import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const mfe = translation<typeof en>()({
  "account.has": 'Sa kont-la pa kapav efase tanki li ena kitsoz dan "{collection}".',
  "account.needed": 'Sa kont-la pa kapav efase tanki "{collection}" ankor bizin kitsoz ladan.',
  atLeastOne: '"{field}" bizin omwin 1.',
  choiceGone: '"{field}" nepli la, ouswa li pa finn pibliye. Swazir ankor.',
  duplicate: 'Deza ena enn avek mem "{fields}", ouswa kikenn pe pey pou li.',
  mustBeAfter: '"{later}" bizin vinn apre "{earlier}".',
  stillNeeded: "{collection} ankor bizin sa. Efas li laba avan.",
  "range.below": '"{field}" pa kapav desann anba {limit}.',
  "range.above": '"{field}" pa kapav depas {limit}.',
  "full.any": "Pena ase plas dan {collection}.",
  "full.anyThen": "Pena ase plas dan {collection} dan sa ler-la.",
  "full.choice": 'Pena ase plas dan {collection} pou sa "{field}"-la.',
  "full.choiceThen": 'Pena ase plas dan {collection} pou sa "{field}"-la dan sa ler-la.',
  "full.rule": 'Pena ase plas dan {collection} pou "{rule}".',
  "full.ruleThen": 'Pena ase plas dan {collection} pou "{rule}" dan sa ler-la.',
  "preview.only": "Sa zis enn apersi",
  "preview.onlyWhy":
    "Seki ou finn seye pa marse isi. Dan enn apersi, nanye pa anrezistre, nanye pa avoye ek nanye pa peye.",
  back: "Retourne",
  "preview.over": "Sa apersi-la fini",
  "preview.overWhy":
    "So lien marse enn sel fwa, dan enn sel navigater. Ouver apersi-la ankor depi Studio.",
  "form.title": "Sa pa finn ale",
  "form.check": "Koriz sa, apre avoy li ankor.",
  "form.elsewhere": "Sa form-la sorti depi enn lot sit.",
  "form.trap": "Les bwat kasiet-la vid, apre avoy ankor.",
  "form.tooFast": "Sa ti tro vit. Avoy li ankor, silvouple.",
  "form.tooOften": "Finn avoy sa tro souvan depi ou rezo. Sey ankor pli tar.",
  "form.tooLarge": "Sa bann fisie-la tro gro. Swazir bann pli tipti.",
  "form.unreadable": "Pa finn kapav lir sa. Retourne, apre avoy li ankor.",
  "form.preview": "Sa enn apersi, nanye pa finn avoye.",
  "form.gone": "Sa form-la nepli la.",
  "form.another": "Swazir enn lot.",
});
