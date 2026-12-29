/** Checkout and the order link share the site's palette and heading font. */
export const buyerStyles = `
.column{max-width:66.25rem;font-size:.875rem;overflow-wrap:anywhere}
.site{margin-bottom:1.5rem;padding-bottom:1rem;border-bottom:1px solid var(--rule);font:650 1.5rem/1.25 var(--heading);letter-spacing:-.04em}
.title{font-size:1.75rem;letter-spacing:-.035em}
.lead{margin-bottom:1.25rem}
.purchase{display:grid;gap:1.5rem;align-items:start;margin-top:1.25rem}
.purchase>*{min-width:0}
.purchase section{padding:1.25rem 0 0;margin-top:1.25rem}
.purchase h2,legend{font:600 1rem/1.4 var(--heading);margin:0 0 .75rem;letter-spacing:-.015em}
h3{margin:1rem 0 .625rem;font-size:1rem}
.field{margin-bottom:.875rem}
.field>label,legend{font-weight:550}
.field:has(#field-phone:required) label span{display:none}
.field>label:not(.check){margin-bottom:.25rem}
input:not([type=checkbox],[type=radio]),select{min-height:2.75rem;padding:.5rem .75rem;font-size:1rem}
.help,.wrong{font-size:.8125rem}
.check{align-items:center;min-height:2.75rem;cursor:pointer}
.check input{width:1rem;height:1rem;margin:0}
.options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));gap:.625rem}
.options .check{padding:.75rem;border:1px solid var(--rule);border-radius:.5rem}
.options .check:has(:checked){border-color:var(--accent);background:var(--soft);color:var(--onSoft)}
.options .help{display:block;white-space:pre-line}
.summary{background:var(--soft);color:var(--onSoft);padding:1.375rem;border-radius:.75rem}
.summary h2{display:flex;align-items:baseline;justify-content:space-between;gap:1rem}
.summary a{font:500 .875rem/1.5 var(--font)}
.summary summary{cursor:pointer;font-weight:600;font-variant-numeric:tabular-nums}
.summary[open] summary{margin-bottom:1rem}
.sums{margin:0}
.sums>div{align-items:center;gap:1rem;padding:.5rem 0;border:0}
.sums .item{padding:.75rem 0}
.sums .item+.item,.sums .total{border-top:1px solid var(--rule)}
.sums .total{margin-top:.375rem;padding-top:.75rem}
.sums>div:last-child{border-bottom:0}
.sums dd{margin-inline-start:auto}
.item dt{display:flex;align-items:center;gap:.75rem}
.item img{width:3rem;height:3.25rem;object-fit:cover;border-radius:.5rem}
.item .help{display:block}
.today{font-size:1.0625rem}
button,.button{min-height:2.8125rem;margin:.75rem 0;font-size:.9375rem}
button:disabled{cursor:default;opacity:.55}
progress{appearance:none;background:transparent;width:100%;height:.625rem;border:1px solid var(--edge);border-radius:.25rem;overflow:hidden;accent-color:var(--text)}
progress.pending{background:repeating-linear-gradient(120deg,transparent 0 3px,#b57913 3px 5px)}
progress::-webkit-progress-bar{background:transparent}
progress::-webkit-progress-value{background:var(--text)}
progress::-moz-progress-bar{background:var(--text)}
.notice{margin-bottom:1rem}
.notice p+p{margin-top:.375rem}
.review{background:color-mix(in srgb,#d99522 11%,var(--background));color:var(--text);border-inline-start:.25rem solid #b57913}
.summary summary span{margin-inline-start:.5rem}
@media(min-width:48rem){
.column{padding:1.5rem 2rem 4rem}
.purchase{grid-template-columns:minmax(0,1.12fr) minmax(0,1fr);gap:clamp(2rem,4vw,3.5rem)}
.purchase>.summary{grid-column:2;grid-row:1}
.purchase>form{grid-column:1;grid-row:1}
.summary summary{display:none}
.fields{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:.75rem}
}
@media(max-width:47.999rem){
.summary{padding:1rem}
.summary summary{padding:.25rem 0}
}
`;
