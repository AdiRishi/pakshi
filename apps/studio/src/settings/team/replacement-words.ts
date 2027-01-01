import { inLanguages } from "../../i18n/words.ts";

export const replacementWords = inLanguages({
  en: {
    replace: "Replace account…",
    review: "Review replacement…",
    pending: (until: string) => `Replacement invitation. The link expires ${until}`,
    title: (name: string) => `Replace the account for ${name}`,
    reissue: "Review the replacement invitation",
    current: "Current access",
    previous: "Pending invitation",
    next: "New invitation",
    identity:
      "I contacted them outside Pakshi and confirmed their identity and access to this email address.",
    verify: "Confirm their identity and email address outside Pakshi first.",
    lost: "Change or remove unavailable assignments before you continue.",
    unavailable: (id: string) => `Unavailable (${id})`,
    remove: (directory: string) => `Remove assignments in ${directory}`,
    revoked:
      "This signs them out everywhere. Their password, authenticator, recovery codes, reset links and invitations they sent stop working. Their earlier work stays under their name.",
    rotated:
      "The old invitation link will stop working. Only the new invitation will give them access.",
    fresh:
      "They'll set a new password when they accept. If access changes first, review the invitation again.",
    submit: "Replace account",
    send: "Reissue invitation",
    stale: "Check the team and review access again.",
    cancel:
      "The link stops working and the assignments on this invitation are lost. The old account stays closed.",
  },
  fr: {
    replace: "Remplacer le compte…",
    review: "Revoir le remplacement…",
    pending: (until) => `Invitation de remplacement. Le lien expire ${until}`,
    title: (name) => `Nouveau compte pour ${name}`,
    reissue: "Revoir l'invitation de remplacement",
    current: "Accès actuel",
    previous: "Invitation en attente",
    next: "Nouvelle invitation",
    identity:
      "J'ai vérifié en dehors de Pakshi l'identité de cette personne et son accès à cette adresse e-mail.",
    verify: "Vérifiez d'abord son identité et son adresse e-mail en dehors de Pakshi.",
    lost: "Modifiez ou retirez les affectations indisponibles avant de continuer.",
    unavailable: (id) => `Indisponible (${id})`,
    remove: (directory) => `Retirer les affectations dans ${directory}`,
    revoked:
      "Toutes ses sessions se ferment. Son mot de passe, son application d'authentification, ses codes de récupération, ses liens de réinitialisation et les invitations envoyées cessent de fonctionner. Son travail reste à son nom.",
    rotated:
      "L'ancien lien ne fonctionnera plus. Seule la nouvelle invitation donnera accès au site.",
    fresh:
      "La personne choisira un nouveau mot de passe en acceptant. Si les accès changent entre-temps, revoyez l'invitation.",
    submit: "Remplacer le compte",
    send: "Renvoyer l'invitation",
    stale: "Vérifiez l'équipe et revoyez les accès.",
    cancel:
      "Le lien ne fonctionnera plus et les affectations de cette invitation seront perdues. L'ancien compte restera fermé.",
  },
});
