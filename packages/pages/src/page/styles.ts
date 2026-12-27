import type { SiteDefinition } from "@repo/definition";

import { palettesFor, type Palette } from "../palette.ts";

type Look = SiteDefinition["pages"]["look"];

const names = [
  "background",
  "text",
  "muted",
  "edge",
  "rule",
  "soft",
  "onSoft",
  "dangerOnSoft",
  "accent",
  "onAccent",
  "danger",
] as const satisfies readonly (keyof Palette)[];

/**
 * An older browser that doesn't know `light-dark` gets the light colours. Inside a page of the site,
 * its background shows through as soon as we know which one it is. Browsers put white or black behind
 * a frame with another `color-scheme` than the page around it, so it is dark only if the site can be.
 */
function colours(look: Look) {
  const { light, dark } = palettesFor(look);
  const declare = (value: (name: keyof Palette) => string) =>
    names.map((name) => `--${name}:${value(name)};`).join("");
  return `:root{color-scheme:light;${declare((name) => light[name])}}
@supports (color:light-dark(red,red)){
:root{color-scheme:light dark;${declare((name) => `light-dark(${light[name]},${dark[name]})`)}}
${look?.dark ? "" : ":root.framed{color-scheme:light}"}}
${look?.background === undefined ? "" : ".framed body{background:none}"}`;
}

const device = 'system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif';

/** A file gets a name here, because the site's stylesheet can call it anything. */
function fonts({ font = device, headingFont = font }: NonNullable<Look> = {}) {
  const declare = (name: string, value: string) => {
    if (!value.startsWith("/")) return `:root{--${name}:${value}}`;
    // A file with one weight shows that one, and never a copy that the browser made bold.
    return `@font-face{font-family:"${name}";src:url("${value}");font-weight:100 900;font-display:swap}
:root{--${name}:"${name}",${device}}`;
  };
  return `${declare("font", font)}\n${declare("heading", headingFont)}`;
}

const rules = `
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--background);color:var(--text);font:1.0625rem/1.5 var(--font);overflow-wrap:break-word}
.column{max-width:26rem;margin:0 auto;padding:1.25rem 1.25rem 4rem}
.column.wide{max-width:36rem}
.site{margin:0 0 3rem;font-weight:600}
.site a{color:inherit;text-decoration:none}
.site a:hover{text-decoration:underline;text-underline-offset:.2em}
.title{margin:0 0 .5rem;font:650 1.875rem/1.15 var(--heading);letter-spacing:-.018em;text-wrap:balance}
.framed .title{font-size:1.5rem}
section h2{margin:0 0 .75rem;font:650 1.1875rem/1.3 var(--heading)}
p{margin:0 0 1rem}
.lead,.help{color:var(--muted)}
.lead{margin-bottom:1.75rem}
.help{margin:.25rem 0 0;font-size:.9375rem}
strong{font-weight:600;color:var(--text)}
a{color:var(--accent);text-underline-offset:.2em}
form{margin:0}
form+form{margin-top:.75rem}
.field{margin:0 0 1.25rem;padding:0;border:0;min-width:0}
.field>label,legend{display:block;margin:0 0 .375rem;padding:0;font-weight:600}
.field>label:not(.check) span,legend span{font-weight:400;color:var(--muted)}
input:not([type=checkbox],[type=radio],[type=file]),select,textarea{display:block;width:100%;min-height:3rem;padding:.625rem .75rem;border:1px solid var(--edge);border-radius:.5rem;background:var(--background);color:var(--text);font:inherit}
select{appearance:none;padding-inline-end:2.5rem;background-image:linear-gradient(45deg,transparent 50%,var(--text) 50%),linear-gradient(135deg,var(--text) 50%,transparent 50%);background-position:calc(100% - 1.25rem) 52%,calc(100% - .875rem) 52%;background-size:.375rem .375rem;background-repeat:no-repeat}
[dir=rtl] select{background-position:.875rem 52%,1.25rem 52%}
textarea{min-height:7rem;resize:vertical}
input[type=file]{display:block;width:100%;font:inherit;font-size:.9375rem}
input:is([type=checkbox],[type=radio]){flex:none;width:1.25rem;height:1.25rem;margin:.1875rem 0 0;accent-color:var(--accent)}
.sums{margin:0 0 1.5rem}
.sums>div{display:flex;justify-content:space-between;gap:1rem;padding:.625rem 0;border-top:1px solid var(--rule)}
.sums>div:last-child{border-bottom:1px solid var(--rule)}
.sums dd{margin:0;font-variant-numeric:tabular-nums;white-space:nowrap}
.sums .total{font-weight:650}
iframe.provider{display:block;width:100%;height:40rem;max-height:80vh;border:1px solid var(--rule);border-radius:.5rem}
.check{display:flex;gap:.625rem;padding:.375rem 0;font-weight:400}
.field>label.check{display:flex;margin:0;font-weight:400}
[aria-invalid=true]:is(input,select,textarea){border-color:var(--danger)}
.wrong{margin:.375rem 0 0;color:var(--danger);font-size:.9375rem;font-weight:500}
input.code{font-size:1.5rem;letter-spacing:.12em;font-variant-numeric:tabular-nums}
button,.button{display:flex;align-items:center;justify-content:center;gap:.625rem;width:100%;min-height:3rem;padding:.625rem 1rem;border:1px solid var(--accent);border-radius:.5rem;background:var(--accent);color:var(--onAccent);font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
button:hover,.button:hover{filter:brightness(1.12)}
button:active,.button:active{filter:brightness(.92)}
.second{border-color:var(--edge);background:transparent;color:var(--text)}
.second:hover{filter:none;background:var(--soft);color:var(--onSoft)}
.danger{border-color:var(--danger);background:transparent;color:var(--danger)}
.danger:hover{filter:none;background:var(--soft);color:var(--dangerOnSoft)}
.plain{display:inline;width:auto;min-height:0;padding:.25rem 0;border:0;background:none;color:var(--accent);font-weight:400;text-decoration:underline;text-underline-offset:.2em}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
input:not([type=checkbox],[type=radio],[type=file]):focus-visible,select:focus-visible,textarea:focus-visible{outline-offset:-1px}
[aria-invalid=true]:focus-visible{outline-color:var(--danger)}
.or{display:flex;align-items:center;gap:.75rem;margin:1.25rem 0;color:var(--muted);font-size:.9375rem}
.or::before,.or::after{content:"";flex:1;height:1px;background:var(--rule)}
.others{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;margin-top:1.5rem}
.others form{margin:0}
.others a{padding:.25rem 0}
.notice{margin:0 0 1.5rem;padding:.75rem 1rem;border-radius:.5rem;background:var(--soft);color:var(--onSoft)}
.notice p,.notice ul{margin:0}
.notice ul{padding-inline-start:1.25rem}
.notice a{color:inherit}
.notice.bad{background:none;border:1px solid var(--danger);color:var(--danger)}
section{padding:2rem 0;border-top:1px solid var(--rule)}
.framed .column{margin:0;padding:.25rem}
.framed section:last-child{padding-bottom:0}
@media (min-width:40rem){
.column{padding-top:2.5rem}
.site{margin-bottom:4.5rem}
.wide button:not(.plain),.wide .button{display:inline-flex;width:auto;min-width:9rem}
}
@media (prefers-contrast:more){:root{--muted:var(--text);--edge:var(--text)}}
`;

export const stylesFor = (look: Look) => fonts(look) + colours(look) + rules;
