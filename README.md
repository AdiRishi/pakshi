<div align="center">

<img src=".github/images/pakshi.svg" alt="Pakshi" width="230">

**Your coding agent builds the website. Your team runs it.**

[Get started](#get-started) · [Documentation](https://adirishi.github.io/pakshi/) · [Examples](examples/README.md)

</div>

Pakshi is a TypeScript framework for business websites that you host in your own Cloudflare account. It gives your coding agent a backend for bookings, payments and publishing. Your team gets **Studio**, an admin app tailored to the site your agent builds.

<picture>
  <source media="(max-width: 600px)" srcset=".github/images/booking-mobile.gif">
  <img src=".github/images/booking.gif" alt="A coding agent gets a brief for a sailing club with eight places per trip. A visitor books the last place. The website shows the trip is full and Pakshi Studio adds the eighth sailor to the crew's list.">
</picture>

## Get started

Give your coding agent this link and tell it what you want to build.

```text
https://adirishi.github.io/pakshi/agents.md
```

> We run a sailing club. Let visitors book a trip with us. Limit each trip to eight people and give the crew a list of who's coming.

To try Pakshi yourself, use Node 26 and run `npm create pakshi my-site`. You need no Cloudflare account until you deploy.

## Choose where the site runs

- **Your Cloudflare account.** [Deploy the site](https://adirishi.github.io/pakshi/deploy/#deploy-standalone) straight to it. You need no Pakshi account or console.
- **A Worker you already run.** [Add Pakshi to the app](https://adirishi.github.io/pakshi/existing-app/). It keeps its routes, sign-in and release process.
- **Your organization's Pakshi Cloud.** If another team hosts sites for you, put its console address in the brief, as in "Our Pakshi console is https://pakshi.acme-sites.com." To host sites for several organizations yourself, [install Pakshi Cloud](https://adirishi.github.io/pakshi/host/).

## What Pakshi gives you

- **Your own design.** You control the pages, styles and routes.
- **A built-in backend.** Pakshi handles accounts, payments, orders and email. Set the [eight-person limit](https://adirishi.github.io/pakshi/sailing-club/) in TypeScript. Pakshi enforces it even when two people try to book the last place.
- **A workspace for staff.** Studio turns the fields your agent defines into forms. Give each role the permissions it needs and add custom screens, like a [class register](examples/singing-school/README.md). Tutors can take attendance without touching code.

[Contributing to Pakshi](CONTRIBUTING.md)
