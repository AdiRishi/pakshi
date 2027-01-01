---
"@pakshi/cli": patch
---

The **Problems** page of a hosted site now says when it couldn't check for stopped jobs. It used to say that nothing broke, or to show no log at all if the installation's Cloudflare token lacked a permission. It also stays readable during a release, when it used to run into its own limit and show a refusal in place of the errors.
