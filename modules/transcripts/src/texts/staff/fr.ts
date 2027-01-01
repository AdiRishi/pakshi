import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  "did.transcripts.write": "A fait transcrire {thing}",
  paused:
    "La suite dépasse le quota quotidien de transcription. Demandez à l’administrateur de le relever. Pakshi vérifiera à nouveau le quota.",
  enoughToday:
    "Le temps de transcription restant ne suffit pas pour la suite. Pakshi reprendra automatiquement.",
  unavailable:
    "Pakshi n’a pas pu vérifier le quota de transcription. Il réessaiera automatiquement.",
  "job.write": "La transcription de « {name} » n'est pas encore écrite",
  notHeard: "Cloudflare n'a pas pu l'écouter.",
  notHere:
    "Pakshi ne peut pas écouter sur cet ordinateur. Cela marche une fois le site en ligne, car c'est l'IA de Cloudflare qui le fait.",
  "sound.aDay":
    "Ce fichier dit qu'il dure plus d'un jour. Découpez-le en plusieurs, ou exportez-le à nouveau si ce n'est pas vrai.",
  "sound.cutOff":
    "Il manque la fin de ce fichier, comme après un téléchargement interrompu. Envoyez le fichier entier.",
  "sound.damaged": "Pakshi ne peut pas lire ce fichier. Il est peut-être endommagé.",
  "sound.exportAgain": "Exportez-le à nouveau en MP4 avec un son AAC, ou en MP3.",
  "sound.fragments":
    "Ce MP4 a été enregistré en fragments, comme le font les enregistreurs d'écran et les navigateurs.",
  "sound.gone": "Cet enregistrement n'est plus là.",
  "sound.kind": "Ce n'est ni un MP4, ni un M4A, ni un MP3, ni un WAV.",
  "sound.none": "Ce film n'a pas de son.",
  "sound.notAac": "Le son de ce fichier n'est pas en AAC.",
  stoppedOnTheWay: "Cela s'est arrêté en route. Relancez, et cela reprend à cet endroit.",
  usedUp:
    "Le quota gratuit de Cloudflare pour aujourd'hui est épuisé. Cela reprend demain, ou plus tôt si le compte Cloudflare passe à l'offre Workers Paid.",
  "sound.tooLarge":
    "Pakshi ne peut donc pas le découper, et il est trop long pour être écouté en une fois.",
});
