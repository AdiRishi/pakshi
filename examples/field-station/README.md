# Cairn Field Station

Six volunteers can sleep at Cairn each night. A volunteer reserves one to four bunks for the group. Anyone can check availability. Only the volunteer and staff with access to the register can see who's staying.

Use Node 26 and run these commands at the repository root.

```sh
pnpm install
pnpm example field-station
```

The terminal prints the site, a local Studio address and dates for the sample stays. The dates follow the station's clock in Scotland. Restart the example to reset the bookings.

## Book the last two bunks

1. Open the visitor address. Choose **2** under **Bunks for your group**.
2. Press the two nights listed in the terminal. The first press sets your arrival. The second sets your last night. Check that you leave the following morning.
3. Choose **Sign in and reserve**. Enter `isla@example.com` and copy the code from the terminal. The site completes the reservation after you sign in.
4. Reload the page. Look for your stay under **Your stays**. Open the site in a private window. Both nights are full, but Isla's name stays private.
5. In Isla's window, open **Cancel this stay** for the new booking and choose **Give up 2 bunks**. Reload the private window. Both nights have two free bunks again.

To see the register, open the warden invitation from the terminal in a separate private session. The warden can read stays in Studio. Only the volunteer can cancel through the booking page.

## How a stay uses space

[The site definition](src/site.ts) counts the bunks in each booked stay. The arrival date counts. The departure date is free for the next group. A cancelled stay remains in the register and uses no bunks.

[The chart](src/components/bunk-chart.tsx) shows fourteen nights at a time. It can go out of date while someone chooses a stay. [The reservation action](src/pages.ts) saves the whole stay at once and handles a refusal if another group got there first. [The tests](tests/stays.test.ts) check that only one volunteer gets the last bunk and that someone else can't cancel a booking.
