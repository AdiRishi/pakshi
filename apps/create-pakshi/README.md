# create-pakshi

Create a [Pakshi site](https://adirishi.github.io/pakshi/agents.md) with Node 26.

```sh
npm create pakshi my-site
cd my-site
npm run dev
```

The site has one page, whose headline staff can edit in Studio, and one test. Its `AGENTS.md` points to the guides installed with this version, including a complete sailing club site.

You need no Cloudflare account to build and try the site. When it's ready, [deploy it to your own account](https://adirishi.github.io/pakshi/deploy/#deploy-standalone).

If your organization hosts sites on Pakshi Cloud, run `npm create pakshi my-site -- --origin https://pakshi.acme-sites.com` with its HTTPS origin. The starter saves it in `pakshi.json`. In the site folder, run `npx pakshi login` and then `npx pakshi link <project>` once you have access to a project.

Use `.` for the folder that you are in, if it is empty. `--no-install` leaves out the installation of the packages.
