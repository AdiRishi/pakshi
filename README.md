# Pakshi

Pakshi is a TypeScript framework for business websites on Cloudflare Workers. Tell your coding agent what customers should see and what your team needs to do. It builds the site and sets up **Studio**, where staff can publish pages, take bookings and ship orders without touching code.

[Try the shop locally](#try-the-shop-locally) · [Build your site](#build-your-site) · [Browse the examples](examples/README.md)

![Slake's weekend sale. A leaning jug, a cracked bowl and a cup with a gap in the glaze sit on a shelf above close-ups of their flaws.](.github/images/slake.webp)

The potters at [Slake](examples/pottery/README.md) sell seconds. Before they can list a piece, Studio asks them to describe the flaw and upload a close-up. Buyers see the crack in the bowl before they add it to their basket. [Two fields in TypeScript](examples/pottery/src/site.ts) add those requirements to Pakshi's built-in shop.

## Try the shop locally

Use Node 26 and pnpm 12. The demo simulates payments and prints email in the terminal. You don't need a Cloudflare account or API keys.

```sh
git clone --depth 1 https://github.com/AdiRishi/pakshi.git
cd pakshi
pnpm install
pnpm example pottery
```

Open the **Visitor** and **Studio** links in the terminal. Follow the printed steps to buy the jug and cup, then send them separately in Studio. Reload the buyer's order page to see which tracking number belongs to each piece.

Press Ctrl+C to stop. Run `pnpm example pottery` again to restock the shelf.

## Build your site

Give your coding agent the [Pakshi instructions](https://adirishi.github.io/pakshi/agents.md) and a brief like this. Tell it whether to start fresh or work in an existing app.

```text
Follow https://adirishi.github.io/pakshi/agents.md and start a new site.

We sell pottery seconds in Whitby. Make the home page look like a shelf
in our workshop. There's only one of each piece.

Ask us for a photo and description of each flaw in Studio. Show both
on the shelf and keep the description in the basket. Let us ship one
order in two parcels, each with its own tracking number.

Show me a local demo. Check that two buyers can't both pay for the
same piece. Wait for my approval before going live.
```

Pakshi isn't on public npm yet. To start a new site or add Pakshi to an existing app, give your agent access to a registry with the Pakshi packages. If Pakshi is already installed, your agent can find the guides through `node_modules/pakshi/llms.txt`.

## Explore Pakshi

- [Take attendance at a singing school](examples/singing-school/README.md). Tutors mark students present in Studio. Families see their own children's attendance.
- [Pack a food parcel](examples/food-bank/README.md). The public stock list updates when volunteers pack the last tins of tuna. The family's details stay private.

[Guides by task](https://adirishi.github.io/pakshi/what-to-use/) · [Architecture and contributor guide](CONTRIBUTING.md)
