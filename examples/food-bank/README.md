# Tamar Valley Food Bank

Hill School has asked for a parcel for Sam Pascoe's family of six. They have no cooker and can't eat nuts. The warehouse has six tins of tuna left.

Run `pnpm example food-bank` at the repository root. Open both addresses it prints. Studio opens as the owner. The visitor site sends sign-in codes to the terminal. Press Ctrl+C and run the command again for a fresh day in the warehouse.

The public shelf shows how many items are left and how many more the food bank needs. Family names and delivery details stay in the warehouse and partner pages.

## Start the packing shift

1. In Studio, open **Reports**, then **What is on the shelves**. Look for six tins of tuna on A3.
2. On the visitor site, choose **Sign in**. Enter `ravi@example.com`, choose **Email me a code** and enter the eight digits from the terminal. Ravi is a warehouse volunteer.
3. Under **Volunteer shifts**, choose **Reserve a place** for the 09:00 packing shift. Volunteers can join throughout the day. Try **Give up my place**, then reserve it again.
4. In Studio, open **Lists**, then **Shift bookings**. Open **Ravi Patel**, choose **Save attendance**, tick **Present** and save. Reload the warehouse page. Ravi now sees **Present**.

If a volunteer calls in sick before staff mark them present, a coordinator can choose **Release this place** on today's booking. To stop offering a shift, tick **Retired** on the shift itself. The food bank keeps the past bookings.

## Pack and deliver Sam's parcel

1. Open **Sam Pascoe**. Expand **Not for this household** to see why the list skips peanut butter and rice. Leave the suggested quantities in place and choose **Packed**.
2. Open **Van 1** and choose **Delivered**. The van has no stops left. Reopen **What is on the shelves** in Studio. A3 now has zero tins. On the public page, the tuna shelf shows five gaps, **None left** and **80 more needed**.
3. Sign out of the warehouse. Sign in as `asha@example.com` to see Hill School's referrals. Sam's row should say **Delivered**.

## Plan a collection

Kit Lane missed the bus yesterday. Hill School has sent a new request. In Studio, open **Families and parcels**, choose **Kit Lane** under **Needs a yes**, then **Yes, plan it**. Refresh Hill School's list. Today's request should say **Planned**. Yesterday's cancellation stays under **Earlier**.

## Take on a volunteer

Sign out of Hill School. On the public site, open **How to help**. Under **Give a morning**, enter Mina Green and `mina@example.com`. Choose **Offer to volunteer**.

In Studio, open **Lists**, then **Offers to volunteer**. Open Mina's offer and confirm **Take on, and send an invitation**. Check the terminal for the invitation. Sign in as Mina on the visitor site. Kit is on the warehouse list. The shift says **Full** without naming Ravi.

## Follow the code

- [The seed](demo/seed.mjs) imports [stock and partners](spreadsheets), shifts use-by dates to match today's date in London and runs the same parcel actions as Studio.
- [The site definition](src/site.ts) sets the limit of 14 parcels per van per day. The [referral handler](src/server/referrals.ts) tries the second van when the first fills up.
- The same site definition uses `@example/booking` to limit places on each shift. [Volunteer actions](src/handlers/volunteers.ts) use the module to record attendance.
- [Warehouse actions](src/functions/work.ts) check the volunteer's account. [Packing](src/server/parcels.ts) saves the parcel and deducts its contents in one batch. [Stock](src/server/stock.ts) supplies the oldest usable lots first and calculates public shortages.
- [Family actions](src/handlers/families.ts) let staff approve and reschedule parcels. [Stock reports](src/handlers/stock.ts) use the same counts as the warehouse.

Run `pnpm check` in this directory to build, test and typecheck. For a packing change, run `pnpm exec vitest run tests/parcels.test.ts` first. It covers two volunteers competing for the last box, expiry dates and dietary restrictions.
