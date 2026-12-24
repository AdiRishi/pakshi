# Good Nick bicycle repairs

Good Nick is a fictional repair shop. Staff edit services and prices in Studio. Riders sign in to book a repair, read the estimate and follow the work.

## Try it

Run `pnpm demo` to start with four repair services and prices. Book a puncture repair, move it to Received in Studio, and issue the £42 estimate for a tyre and tube. Ctrl+C discards the demo data. To keep your own changes, start with the steps below.

1. Start the site with your email address.

   ```sh
   pnpm dev --owner you@example.com
   ```

2. Open the file that the launcher names after "Open the private invitation in". Copy the link into your browser and create the owner account. Keep the link private.
3. In **Services**, select **New entry**. Enter a name and a starting price. Under **Other estimates staff can issue**, add the total price for bigger jobs. Select **Review and publish**, then **Publish**.
4. Open the site address that the launcher printed. Select **Book** beside the service. Sign in with a fictional email address. The launcher prints a command that reads the simulated sign-in codes.
5. Book the repair. It appears in **Repairs** in Studio.
6. In Studio, select **Move to a stage** and choose **Received**. Then select **Issue an estimate** and enter `Standard work`, or the name of an estimate from the price list. The rider sees the price in **My repairs**.
7. When the rider agrees, move the repair to **Repairing**, then **Ready**, then **Collected**.

Next time, run `pnpm dev`. Your account, prices and repairs stay in `.pakshi/data` on this computer.

## What staff should know

- The site doesn't email riders about estimates or progress. Call the rider, then record their answer in Studio.
- You can issue a £0 estimate for free work. The site skips negative prices.
- Changing a price affects new estimates only. An issued estimate keeps its price.
- If you withdraw a service, you can still finish repairs that have an estimate. Publish the service again to issue a new one.
- If you get a step wrong, move the repair back one stage. Reopening a cancelled repair restores its stage and estimate.
- You can correct a rider's bike, problem or phone number with the pencil button. The stage and estimate only change through the buttons under the repair.

## Make it yours

| To change                                       | Edit                                 |
| ----------------------------------------------- | ------------------------------------ |
| Name, address, phone, opening days and holidays | `src/shop.ts`                        |
| Home page text                                  | `src/routes/index.tsx`               |
| What a repair records                           | `src/collections/repairs.ts`         |
| Repair stages and what staff can do in each     | `src/repairs.ts`                     |
| What riders read at each stage                  | `src/components/repair-card.tsx`     |
| Colours and type sizes                          | `src/theme.css` and `src/styles.css` |
| Service fields in Studio                        | `src/collections/services.ts`        |

Run `pnpm check` before you share the site.
