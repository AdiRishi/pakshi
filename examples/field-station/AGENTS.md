# Working on Cairn Field Station

Run `pnpm example field-station` at the repository root. Follow [the two-window walkthrough](README.md) to check what Isla and a signed-out visitor see.

- Keep group size, bunk count and the booking window in [station.ts](src/station.ts). The [capacity rule](src/site.ts) decides which stays fit. The chart only reports availability.
- Keep dates in the station's time zone. Test consecutive stays where a group arrives on another group's departure day.
- Read the volunteer's stays through `site.data.stays`. Keep other people's names and booking details out of the public page and its loader data. Wardens use their read-only register in Studio.

Run `pnpm check` here. If you change capacity, try two accounts competing for the last bunk.
