import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const mfe = translation<typeof en>()({
  "file.replace": "Ou finn met enn deza. Swazir enn lot pou ranplas li.",
  none: "Sa paz-la pa egziste",
  noneWhy: "Sa sit-la pena kont.",
  signIn: "Konekte",
  signInLead: "Nou pou avoy ou enn kod par imel.",
  signInLeadNew: "Nou pou avoy ou enn kod par imel. Si ou nouvo isi, li kree ou kont osi.",
  email: "Ladres imel",
  emailWrong: "Ekrir enn ladres imel, kouma asha@example.com.",
  emailCode: "Avoy mwa enn kod",
  linkLead: "Sa lien-la konekte ou kouma {email}.",
  or: "ouswa",
  google: "Kontigne avek Google",
  googleFailed: "Koneksion avek Google pa finn marse. Sey ankor, ouswa servi enn kod par imel.",
  tooMany:
    "Finn demann tro boukou kod. Atann 15 minit ek sey ankor, ouswa rod dernie imel ki nou finn avoye.",
  over: "Sa finn pran tro letan, ouswa kod-la finn deza servi. Rekoumanse.",
  usedUp: "Finn ena tro boukou move kod. Demann enn nouvo.",
  notInvited:
    "{email} pena kont isi. Zis dimounn ki finn invite kapav konekte, avek ladres kot invitasion-la finn ale.",
  codeTitle: "Met ou kod",
  codeLead: "Nou finn avoy enn imel lor {email}. So kod marse pou {minutes} minit.",
  code: "Kod",
  codeHelp: "8 sif. Si ou pa trouv imel-la, get dan spam.",
  codeWrong: "Sa pa kod ki dan dernie imel ki nou finn avoye.",
  another: "Avoy enn nouvo kod",
  otherAddress: "Servi enn lot ladres",
  detailsTitle: "Enn dernie letap",
  detailsLead: "Nou bizin sa pou fini ou kont.",
  finish: "Fini",
  signOut: "Dekonekte",
  signOutAsk: "Dekonekte?",
  signOutLead: "Ou pou bizin enn nouvo kod pou revini.",
  stay: "Res konekte",
  account: "Ou kont",
  signedInAs: "Konekte kouma {email}",
  details: "Detay",
  name: "Nom",
  nameTooLong: "Servi {most} karakter omaksimom.",
  save: "Anrezistre",
  saved: "Ou bann detay finn anrezistre.",
  signingOut: "Dekoneksion",
  everywhereWhy:
    "Si ou ti konekte lor enn telefonn ouswa ordinater ki ou nepli ena, dekonekte partou.",
  everywhere: "Dekonekte partou",
  deleting: "Efas ou kont",
  deletingWhy: "Sa tir ou bann detay ek tou seki pou ou kont.",
  delete: "Efas kont",
  deleteTitle: "Efas ou kont?",
  deleteWhy:
    "Sa efas kont {email} ek tou seki pou li, aster ek pou touletan. Personn pa kapav fer li revini.",
  deletePaid: "Ou bann labonnman arete osi.",
  deleteYes: "Efas pou touletan",
  deleteNo: "Gard mo kont",
  deleteAgain: "Konekte ankor avan",
  deleteAgainWhy:
    "Ou ti konekte ena inpe letan. Pou nou sir ki sa oumem, konekte enn fwa ankor, apre ou kapav efas ou kont.",
  goOn: "Kontigne",
  "mail.code": "{code} se ou kod pou {site}",
  "mail.codeText":
    "Ou kod pou {site} se {code}. Li marse pou {minutes} minit, dan navigater kot ou finn demann li.\n\nPa donn li personn. Okenn dimounn depi {site} pa pou demann ou li.\n\nSi ou pa finn demann enn kod, ou kapav inior sa imel-la.",
  "mail.stranger": "Koneksion lor {site}",
  "mail.strangerText":
    "Kikenn, kitfwa ou, finn sey konekte lor {site} avek sa ladres-la.\n\nPena kont pou sa ladres-la, ek zis dimounn ki finn invite ena enn. Si ou finn gagn enn invitasion, konekte avek ladres kot li finn arive.\n\nSi pa ti ou, ou kapav inior sa imel-la.",
  "mail.invited": "Ou ena enn kont kot {site}",
  "mail.invitedText":
    "Aster ou ena enn kont kot {site}. Konekte isi:\n\n{link}\n\n{how}\n\nSi ou pa ti pe atann sa imel-la, ou kapav inior li.",
  "mail.byCode":
    "Servi sa ladres imel-la, {email}. Apre ou gagn enn kod par imel, alor ou pa bizin modpas.",
  "mail.byGoogle": "Servi ou kont Google avek sa ladres imel-la, {email}.",
});
