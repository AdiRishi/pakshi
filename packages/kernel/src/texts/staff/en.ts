export const en = {
  "added.job": "Something that the module {id} does by itself failed",
  "added.silent": "The module {id} couldn't say what needs you",
  "added.silentWhy": "The reason is in the logs. Tell whoever built the site.",
  "did.jobs.dismiss": "Took off the list: {thing}",
  "did.jobs.run_again": "Tried again: {thing}",
  "job.locked": "The site got another key before this was done, and only the old one opens it.",
  "job.cutOff": "It took too long, so it was stopped each time.",
  "job.forgotten": "Something failed that was about somebody who is erased",
  "job.goesOn": "Pakshi is still trying.",
  "job.gone": "This isn't there any more. Somebody else may have tried it again.",
  "job.often": "This happened {count} times, first on {since}.",
  "job.over": "Pakshi has stopped trying.",
  "job.handler": '"{name}" failed',
  "job.goneHandler":
    "The site has no handler with this name any more, so nothing did this for {event}.",
  "job.loop":
    "It set itself off again and again, so Pakshi stopped it. Whoever built the site can repair it.",
  "job.siteAdvice": "If it stays here, tell whoever built the site.",
  "job.unknown": "Something that Pakshi does by itself failed",
  "job.unknownAdvice": "If it stays here, tell whoever looks after the site.",
  "job.refused": 'Whoever pressed the button was refused: "{why}"',
  "problems.again":
    'Somebody can choose "Try again" in Studio once the cause is gone. If you don\'t know the cause, send this email to whoever built the site.',
  "problems.never":
    'Pakshi can\'t try this again. Send this email to whoever built the site, and choose "Dismiss" in Studio once it is dealt with.',
  "problems.email": "Something went wrong",
  "problems.heading": "This needs you",
  "problems.more": { one: "And one more.", other: "And {count} more." },
  "problems.open": "Open Studio",
  "problems.opening": "Something went wrong on {site}, and it won't come right by itself.",
  "problems.site": "Name of the site",
  "problems.subject": "{site}: something went wrong",
  "problems.until":
    "Until somebody does something about these, they stay undone. You get an email about the same problem once a day at most.",
  "problems.when":
    "When Pakshi has given something up, or something else needs a person. About the same problem once a day at most.",
  "log.byButton": '{what}, with the button "{button}"',
  "log.goneAccount": "an account that was deleted ({id})",
  "log.gone": "something that is gone",
  "log.hidden": "Changed something that your role doesn't show",
} as const;
