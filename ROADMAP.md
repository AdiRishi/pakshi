# What is left

| Work                                | Done when                                                                                                                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Razorpay and mIPS                   | Both went through the checks below in their test mode. That needs a real account with each. Stripe has passed them.                                                                          |
| Real payments                       | A small sale and its refund worked with real money. The modules then accept live keys.                                                                                                       |
| A customer's domain on Pakshi Cloud | A domain from another account was connected and got its certificate. So far, only stand-ins for Cloudflare have answered. This needs Cloudflare for SaaS on a zone that serves nothing else. |
| The API token of Pakshi Cloud       | A deployment worked with a token that has only [the permissions we name](tooling/managed/README.md#install-or-update). So far, we used a login that may do more.                             |
| Release                             | The packages are on npm. Adi does this.                                                                                                                                                      |

## Before live payments

Run these with every provider and every kind of payment that will be offered.

- A buyer closes the browser after paying. The saved recipient still gets the purchase, also if somebody else paid.
- A second payment can't start while the outcome of the first is unknown.
- A buyer opens a payment page, the site moves to another merchant account, and the buyer then pays on the old page. The old account completes the sale once.
- A release that removes the only way to complete an open purchase is refused.
- A buyer can pay on a page that they opened before a database restore.
- Staff refund a sale, and the order and the access both end up right.
- A forged or repeated notice changes nothing.

## Later

Nobody is building these.

- On Pakshi Cloud, move a project to another organization, and share a preview of a whole site.
- Let staff make an order or correct one, and send the buyer a payment link.
- Renew a pass automatically.
- A second step when staff sign in.
- Split the tax in the bookkeeper's files by rate.
- On Pakshi Cloud, run other people's modules, and manage projects on a web page.
- Sign in with an account from another service.
- Use another database than D1.
