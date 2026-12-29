# create-pakshi

Create a [Pakshi site](https://adirishi.github.io/pakshi/agents.md) with Node 26. Until the packages are public, use a registry with `create-pakshi`, `pakshi` and `@pakshi/cli`.

```sh
npm create pakshi my-site
cd my-site
npm run dev
```

The site has one page, whose headline staff can edit in Studio, and one test. Its `AGENTS.md` points to the guides installed with this version, including a complete sailing club site.

Use `.` for the folder that you are in, if it is empty. `--no-install` leaves out the installation of the packages.
