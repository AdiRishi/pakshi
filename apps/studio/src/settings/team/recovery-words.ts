import { inLanguages } from "../../i18n/words.ts";

export const recoveryWords = inLanguages({
  en: {
    alone: "You're the only owner of this site",
    why: "Another owner can help if you lose access.",
    powers:
      "Invite only someone you trust. An owner has full control of the site and can remove you from the team.",
    invite: "Invite another owner",
    review: "Review recovery options",
    owners: "Another owner",
    accepted: "Another owner has joined the team.",
    pending:
      "An owner invitation is still pending. The person you invited can help once they accept.",
    none: "There's no other owner on the team.",
    email: "Password reset by email",
    noEmail: "This site can't send password reset links.",
    test: "Send a test from Connections and check your inbox.",
    codes: "Your authenticator",
    no_app: "You haven't connected an authenticator app. Set one up and save the recovery codes.",
    available:
      "You have unused recovery codes. Check that you saved them somewhere safe, separate from your phone.",
    exhausted:
      "You have no recovery codes left. If you still have your app, use a fresh app code and your password to make new ones.",
  },
  fr: {
    alone: "Vous êtes l'unique propriétaire du site",
    why: "Un autre propriétaire peut vous aider si vous perdez l'accès au site.",
    powers:
      "N'invitez qu'une personne de confiance. Un propriétaire a tous les droits sur le site et peut vous retirer de l'équipe.",
    invite: "Inviter un autre propriétaire",
    review: "Vérifier les options de récupération",
    owners: "Autre propriétaire",
    accepted: "Un autre propriétaire a rejoint l'équipe.",
    pending:
      "Une invitation reste en attente. La personne n'aura accès au site qu'après avoir accepté.",
    none: "Il n'y a aucun autre propriétaire dans l'équipe.",
    email: "Réinitialisation par e-mail",
    noEmail: "Ce site ne peut pas envoyer de lien pour changer de mot de passe.",
    test: "Envoyez un e-mail de test depuis les connexions et vérifiez votre boîte de réception.",
    codes: "Votre application d'authentification",
    no_app:
      "Vous n'avez pas relié d'application d'authentification. Reliez-en une et conservez les codes de secours.",
    available:
      "Il vous reste des codes de secours. Vérifiez que vous les avez conservés en lieu sûr, à part de votre téléphone.",
    exhausted:
      "Vous n'avez plus de codes de secours. Si vous avez encore votre application, utilisez un nouveau code de l'application et votre mot de passe pour en créer d'autres.",
  },
});
