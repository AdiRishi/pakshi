# Site SDK feature map

Run Launch and Doctor in [the skill](../SKILL.md) before the selected recipes and Cleanup afterwards.

| Change | Recipe | Proof |
| --- | --- | --- |
| Collection helpers, dates or rendering | [Course](course.md) | A second client reads the saved ID and renders the course title. |
| Form questions or revision conflicts | [Form](form.md) | A stale submission requires a new answer and the retry preserves the first answer. |
| Offer requirements or checkout | [Checkout](checkout.md) | The site prompts for sign-in, then records the quoted amount in the local payment simulation. |

These are developer-facing library paths. Browser behaviour, Cloudflare hosting and actual payment processing require their own verification.
