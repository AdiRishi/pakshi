# Pakshi CLI

- Route target-specific commands through [the site and project helpers](src/with-site.ts). A standalone site uses the owner's Cloudflare account. A Pakshi Cloud project uses its installation's API and permissions.
- Keep `--json` output to [one result or error object](src/output.ts) on stdout. Send progress to stderr. [Confirmation](src/confirm.ts) must work without a prompt in JSON mode and with redirected input.
- For [standalone deployments](src/commands/deploy.ts), `--reviewed` identifies the compiled files, Runtime and Studio. Reuse that output and refuse a mismatch. [The same files can go to another target](tests/integration/review.test.ts). On Pakshi Cloud, approval belongs to the selected preview.
