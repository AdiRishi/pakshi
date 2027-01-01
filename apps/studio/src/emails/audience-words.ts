import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    audience: "Audience",
    preview: "Preview audience",
    eligible: (count: number) =>
      count === 0
        ? "No eligible recipients"
        : count === 1
          ? "1 eligible recipient"
          : `${count} eligible recipients`,
    duplicate: "Duplicates",
    missing: "Missing addresses",
    invalid: "Invalid addresses",
    excluded: "Excluded",
    send: "Send to audience",
    question: (count: number) =>
      count === 1 ? "Send to 1 recipient?" : `Send to ${count} recipients?`,
    consequence: (subject: string, audience: string) =>
      `“${subject}” will go to the reviewed recipients in “${audience}”. You cannot undo this.`,
    simulated: (subject: string, audience: string) =>
      `“${subject}” will go to the test inbox for “${audience}”. Nobody receives an email.`,
    accepted: "Accepted for sending",
    history: "Messages may take a few minutes to appear in delivery history.",
    uncertain: "Send unconfirmed",
    retry: "Retry this send",
    retryQuestion: "Retry the same send?",
    retryWhy:
      "If the site already accepted this send, it will return the original receipt. Otherwise it will try to send the reviewed message.",
    recover:
      "Studio lost the response. Retry this send in this tab. Starting a new send could send the email twice.",
    unavailable: "Receipt unavailable",
    check:
      "The site may already have accepted this send. Check delivery history before sending again. Messages can take time to appear.",
    leave: "Leave this send?",
    leaveWhy:
      "You will lose the option to retry this send. Check delivery history before starting another one.",
  },
  fr: {
    audience: "Destinataires",
    preview: "Vérifier les destinataires",
    eligible: (count) =>
      count === 0
        ? "Aucun destinataire admissible"
        : count === 1
          ? "1 destinataire admissible"
          : `${count} destinataires admissibles`,
    duplicate: "Doublons",
    missing: "Adresses manquantes",
    invalid: "Adresses non valides",
    excluded: "Exclusions",
    send: "Envoyer au groupe",
    question: (count) =>
      count === 1 ? "Envoyer à 1 destinataire ?" : `Envoyer à ${count} destinataires ?`,
    consequence: (subject, audience) =>
      `Les destinataires vérifiés du groupe « ${audience} » recevront « ${subject} ». Cet envoi est définitif.`,
    simulated: (subject, audience) =>
      `La boîte de test recevra « ${subject} » pour le groupe « ${audience} ». Personne ne recevra d’e-mail.`,
    accepted: "Envoi accepté",
    history:
      "Les messages peuvent mettre quelques minutes à apparaître dans l’historique des envois.",
    uncertain: "Envoi non confirmé",
    retry: "Réessayer cet envoi",
    retryQuestion: "Réessayer le même envoi ?",
    retryWhy:
      "Si le site a déjà accepté cet envoi, il renverra le reçu initial. Sinon, il tentera d’envoyer le message vérifié.",
    recover:
      "Studio n’a pas reçu de réponse. Réessayez cet envoi dans cet onglet. Un nouvel envoi risque de créer un doublon.",
    unavailable: "Reçu indisponible",
    check:
      "Le site a peut-être déjà accepté cet envoi. Consultez l’historique avant de renvoyer le message. Les messages peuvent mettre du temps à apparaître.",
    leave: "Quitter cet envoi ?",
    leaveWhy:
      "Vous ne pourrez plus réessayer cet envoi. Consultez l’historique avant de lancer un nouvel envoi.",
  },
});
