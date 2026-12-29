# Pakshi

Pakshi is a TypeScript framework for business websites on Cloudflare Workers. Your coding agent builds the site from your brief. Your team runs it in **Studio**, where they can publish pages, take bookings, and ship orders without editing code.

Your agent can add fields and entire screens to Studio. At [Slake](examples/pottery/README.md), our example pottery shop, every piece has a flaw. The [product form](examples/pottery/src/site.ts) requires the potters to describe it and add a close-up. Buyers see the crack in the bowl before they add it to their basket.

[Write a brief](#build-your-site) · [Try the shop locally](#try-the-shop-locally) · [Browse the examples](examples/README.md)

![Slake's weekend sale. A leaning jug, a cracked bowl and a cup with a gap in the glaze sit on a shelf above close-ups of their flaws.](.github/images/slake.webp)

## Build your site

Pakshi isn't on public npm yet. Your agent needs an installed Pakshi project or access to a registry with the packages. The [local demo](#try-the-shop-locally) works without either.

Give your coding agent the [Pakshi instructions](https://adirishi.github.io/pakshi/agents.md) and a brief like this one. Say whether to start fresh or work in an existing app.

```text
Follow https://adirishi.github.io/pakshi/agents.md and start a new site.

We sell pottery seconds in Whitby. Make the home page look like a shelf
in our workshop. Start with a leaning jug and a cup with a gap in the
glaze. There's only one of each.

When we list a piece in Studio, ask for a close-up of the flaw and a
short description. Show both on the shelf. Keep the description in
the basket. Let us split an order into two parcels, each with its own
tracking number.

Show me a local demo. Check that two buyers can't both pay for the
same jug. Wait for my approval before going live.
```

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

## Explore Pakshi

- [Take attendance at a singing school](examples/singing-school/README.md). Tutors mark students present in Studio. Families see their own children's attendance.
- [Pack a food parcel](examples/food-bank/README.md). The public stock list updates when volunteers pack the last tins of tuna. The family's details stay private.

[Guides by task](https://adirishi.github.io/pakshi/what-to-use/) · [Architecture and contributor guide](CONTRIBUTING.md)
