# Your Pakshi site

This site starts as Mitre, a fictional picture framing workshop. You edit the services in Studio. The rest of the page is in the source code.

Run `pnpm demo` to try the workshop with four published services. Change the price of Gallery frames in Studio, publish it and reload the home page. Ctrl+C discards the demo data.

## Add your first service

1. Start the site with your email address.

   ```sh
   pnpm dev --owner you@example.com
   ```

2. Open the file that the launcher names after "Open the private invitation in". Copy the link into your browser. Keep the link private, because it creates the owner account.
3. Enter your name and choose a password.
4. In **Services**, select **New entry**. Enter a name and a starting price. The description is optional.
5. Select **Preview** to see the draft on the site. Each preview opens once and expires after a minute.
6. Select **Review and publish**, then **Publish**.
7. Open the site address that the launcher printed. The page lists published services with the lowest price first.

Until you publish a service, that section invites visitors to ask for a quote.

Next time, run `pnpm dev` and sign in at the printed Studio address. Your account and content stay in `.pakshi/data` on this computer.

## Make it yours

| To change                                       | Edit                                 |
| ----------------------------------------------- | ------------------------------------ |
| Business name, email, address and opening hours | `src/shop.ts`                        |
| Headline and page text                          | `src/routes/index.tsx`               |
| Browser title                                   | `src/routes/__root.tsx`              |
| Colours and type sizes                          | `src/theme.css` and `src/styles.css` |
| Logo                                            | `public/icon.svg`                    |
| Service fields in Studio                        | `src/collections/services.ts`        |

The page shows up to 100 services. Run `pnpm check` before you share the site.

## Add more

`pnpm exec pakshi docs` lists what you can add, such as bookings, a contact form or email, and prints a guide for each.
