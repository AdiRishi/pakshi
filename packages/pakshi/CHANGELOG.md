# pakshi

## 0.1.0-alpha.3

### Patch Changes

- [#778](https://github.com/AdiRishi/pakshi/pull/778) [`37659c2`](https://github.com/AdiRishi/pakshi/commit/37659c2d6a8c7badcf23bc9fd0cc440993fd6169) Thanks [@AdiRishi](https://github.com/AdiRishi)! - Set `decimals` on number fields to a whole number from 0 to 100. Pakshi now reports the field path when you define a site with invalid precision, before anyone enters a value.

- [#780](https://github.com/AdiRishi/pakshi/pull/780) [`d479c38`](https://github.com/AdiRishi/pakshi/commit/d479c3883b3b69e00b10f7efc87e09690639e037) Thanks [@AdiRishi](https://github.com/AdiRishi)! - `ActionForm` confirms a successful submission without clearing text or files changed while waiting. If you set `thanks`, the message appears below the edited form. A refusal leaves focus where the visitor is editing.

## 0.1.0-alpha.2

### Patch Changes

- Updated dependencies [051f4b1]
- Updated dependencies [1af977c]
- Updated dependencies [a3dc8e0]
- Updated dependencies [0d5ed07]
  - @pakshi/cli@0.1.0-alpha.2

## 0.1.0-alpha.1

### Patch Changes

- ee2eabe: Use `npm create pakshi my-site` to start a site. The default npm release follows the current alpha, and new sites pin the matching SDK and CLI versions.
- Updated dependencies [ee2eabe]
- Updated dependencies [ee2eabe]
  - @pakshi/cli@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- Publish the first Pakshi alpha. Create a TypeScript site, run it locally with Studio, and deploy it to Cloudflare. Module authors can add their own extensions and providers.

### Patch Changes

- Updated dependencies
  - @pakshi/cli@0.1.0-alpha.0
