export const en = {
  "did.email.change": 'Changed the words of the email "{thing}"',
  "did.email.send_to_myself": 'Sent the email "{thing}" to themselves',
  "did.email.set_logo": "Changed {thing}",
  "log.logo": "the logo of the emails",
  "log.file": "File",
  "did.email.send": 'Sent the email "{thing}"',
  "did.email.send_named": 'Sent the email "{thing}"',
  "job.tidy": "The nightly email cleanup failed",
  "job.staff": "Problem sending a staff email to {to}",
  "job.one": 'Problem sending "{subject}" to {to}',
  "job.secret": "Problem sending a private code or link to {to}",
  "job.secretAdvice": "They can ask for a new one.",
  "refused.account":
    "Cloudflare has paused all emails of this account. Whoever looks after the site can ask Cloudflare why.",
  "refused.address": "Cloudflare did not accept this email. Check the address {to}.",
  "refused.any": "Cloudflare did not accept this email.",
  "refused.enoughToday": "The site has sent as many emails as it may in one day.",
  "refused.waits":
    "The site has sent as many emails as it may in one day. These go out by themselves once it may send more.",
  "refused.plan":
    "The site's Cloudflare plan only sends to verified addresses. Whoever looks after the site can change the plan.",
  "refused.secret":
    "The email service refused this message. Check the address {to} before requesting a new code or link.",
  "refused.stopped":
    "Cloudflare no longer sends to {to}, because an email came back or somebody complained. Check the address.",
  "refused.theirServer": "The mail server of {to} did not accept the email. Check the address.",
  "refused.tooLarge": "The email is too large.",
  uncertain:
    "The email service did not confirm whether it accepted this message. Check with the service before sending another.",
  stopped: "The site stopped sending emails before this one went out.",
  tooLate:
    "It could not go out before its code or link stopped working. They can ask for a new one.",
  "refused.sender":
    "Cloudflare doesn't let the site send from {from} yet, so nobody gets its emails. Whoever looks after the site sets up the domain of this address in Cloudflare Email Service.",
  "draft.language": "Choose a language of this site.",
  "draft.paragraph": "Write something in this paragraph or remove it.",
  "change.sample": "Example",
  "change.latest": "Latest order if available",
  "change.onlySample": "Choose an example without customer data for a test email.",
  "change.none": "Pakshi has no such email, or the site isn't in this language.",
  "change.nobody": "Only somebody who works in Studio can get this.",
  "change.tooMany": "You sent yourself many emails in the last hour. Try again later.",
  "change.taken": "Somebody else has changed this in the meantime. Look at both, and save again.",
  "change.fixed": "This can't be changed in this email.",
  "change.unknown": "This email has no {name}. Choose one of its values.",
  "change.tooLong": "This is too long. It can have {most} characters.",
  "place.subject": "Subject",
  "place.heading": "Heading",
  "place.opening": "First sentences",
  "place.note": "Your own note",
  "place.button": "Button",
  "logo.wrong":
    "Choose a PNG, a JPEG or a GIF of at most 1 MB. Many mail programs don't show other pictures.",
  "job.many": { one: "{count} email needs attention", other: "{count} emails need attention" },
} as const;
