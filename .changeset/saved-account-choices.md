---
"@pakshi/cli": patch
"pakshi": patch
---

Account edits, imports and invitations can keep a person's saved choices and email language after a site stops offering them. New answers still have to match the current options. Sign-in links and address change notices use a language the site supports.

The SDK reads a saved email language as `string | null`. Check that the site still offers it before choosing a template.
