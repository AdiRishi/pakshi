export const en = {
  "job.one": '{to} didn\'t get the email "{subject}"',
  "job.secret": "{to} didn't get an email with a code or a link that is only for them",
  "job.secretAdvice": "They can ask for a new one.",
  "refused.account":
    "Cloudflare has paused all emails of this account. Whoever looks after the site can ask Cloudflare why.",
  "refused.address": "Cloudflare did not accept this email. Check the address {to}.",
  "refused.any": "Cloudflare did not accept this email.",
  "refused.enoughToday":
    "The site has sent as many emails as it may in one day. It can send again tomorrow.",
  "refused.plan":
    "The site's Cloudflare plan only sends to verified addresses. Whoever looks after the site can change the plan.",
  "refused.stopped":
    "Cloudflare no longer sends to {to}, because an email came back or somebody complained. Check the address.",
  "refused.theirServer": "The mail server of {to} did not accept the email. Check the address.",
  "refused.tooLarge": "The email is too large.",
  stopped: "The site stopped sending emails before this one went out.",
  tooLate:
    "It could not go out before its code or link stopped working. They can ask for a new one.",
  "refused.sender":
    "Cloudflare doesn't let the site send from {from} yet, so nobody gets its emails. Whoever looks after the site sets up the domain of this address in Cloudflare Email Service.",
  "job.many": { one: "{count} email wasn't sent", other: "{count} emails weren't sent" },
} as const;
