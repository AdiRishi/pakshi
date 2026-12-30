/**
 * The look of a document, on paper and on a screen. It is black on white wherever it is, because it
 * is a page to print. The fonts are those that Cloudflare's browser has too, in every script.
 */
export const stylesFor = (paper: "A4" | "letter") => `
@page{size:${paper};margin:16mm 16mm 18mm;@bottom-right{content:counter(page) " / " counter(pages);font:8pt Helvetica,Arial,sans-serif;color:#5f6368}}
*,*::before,*::after{box-sizing:border-box}
:root{color-scheme:only light}
body{margin:0;background:#fff;color:#17181a;font:10pt/1.45 Helvetica,Arial,"Noto Sans Devanagari","Noto Sans Arabic",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,p,dl,dd,address{margin:0;font-style:normal;font-weight:400}
small{display:block;color:#5f6368;font-size:8.5pt}
address span{display:block}
header{display:flex;justify-content:space-between;gap:2rem}
.seller{max-width:50%}
.name{margin-bottom:.35rem;font-size:13pt;font-weight:700;line-height:1.25}
.about{min-width:42%}
h1{margin-bottom:.6rem;font-size:19pt;font-weight:700;line-height:1.15;letter-spacing:-.01em}
:lang(hi) h1,:lang(ar) h1{letter-spacing:0;line-height:1.4}
h1 small{margin-top:.15rem;font-size:9.5pt;font-weight:400;letter-spacing:0}
dl>div{display:flex;justify-content:space-between;gap:1.5rem}
.about dl>div{padding:.15rem 0}
.about dd{overflow-wrap:anywhere}
dt{color:#5f6368}
dd{text-align:end;font-variant-numeric:tabular-nums}
.buyer{margin:2rem 0 1.75rem;max-width:50%}
h2{margin-bottom:.2rem;color:#5f6368;font-size:10pt}
strong{display:block;font-weight:700}
table{width:100%;border-collapse:collapse}
thead{display:table-header-group}
tr{break-inside:avoid}
th,td{padding:.5rem 0 .5rem .9rem;vertical-align:top;text-align:end;font-weight:400;font-variant-numeric:tabular-nums}
[dir=rtl] :is(th,td){padding:.5rem .9rem .5rem 0}
:is(th,td):first-child,[dir=rtl] :is(th,td):first-child{padding-inline:0;text-align:start}
thead th{border-bottom:1.5px solid #17181a;color:#5f6368;font-size:8.5pt;vertical-align:bottom}
tbody :is(th,td){border-bottom:1px solid #dfe1e5}
tbody th{width:34%}
td{white-space:nowrap}
td:last-child{font-weight:700}
.totals{width:52%;margin:1rem 0 0;margin-inline-start:auto;break-inside:avoid}
.totals>div{padding:.25rem 0}
.gross{margin-top:.35rem;padding-top:.6rem!important;border-top:1.5px solid #17181a;font-size:12pt}
.gross :is(dt,dd){color:inherit;font-weight:700}
footer{margin-top:2.25rem;color:#3c4043;font-size:9pt;break-inside:avoid}
footer p{margin-bottom:.5rem}
.registered{display:flex;gap:1rem;align-items:flex-start;margin-bottom:1rem;break-inside:avoid}
.registered svg{display:block;width:28mm;height:28mm}
.code{overflow-wrap:anywhere}
.own{white-space:pre-line}
@media screen{
body{background:#f1f2f4}
article{max-width:52rem;min-height:73.5rem;margin:0 auto 3rem;padding:3.5rem;background:#fff;box-shadow:0 1px 3px #0002}
.bar{display:flex;align-items:center;justify-content:flex-end;gap:.75rem;max-width:52rem;margin:0 auto;padding:1.25rem 0}
.bar p{flex:1;color:#3c4043}
.bar a,.bar button{padding:.6rem 1rem;border:1px solid #17181a;border-radius:.5rem;background:#17181a;color:#fff;font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
.bar button{background:none;color:inherit}
.bar :is(a,button):hover{opacity:.85}
.bar :is(a,button):focus-visible{outline:2px solid #17181a;outline-offset:2px}
}
@media print{.bar{display:none}}
@media screen and (max-width:56rem){.bar{padding-inline:1rem}article{margin-bottom:0}}
@media screen and (max-width:44rem){
body{font-size:11pt}
article{min-height:0;padding:1.75rem 1rem 3rem;box-shadow:none}
.bar{flex-wrap:wrap}
.bar p{flex-basis:100%}
header{flex-direction:column-reverse;gap:1.5rem}
.seller,.buyer,.about,.totals{width:auto;max-width:none}
thead{display:none}
tbody tr{display:block;padding:.75rem 0;border-bottom:1px solid #dfe1e5}
tbody :is(th,td){display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 1rem;width:auto;padding:.1rem 0!important;border:0}
tbody th{display:block;font-weight:700}
td:empty{display:none}
td::before{content:attr(data-label);flex:1;color:#5f6368;font-weight:400;text-align:start}
td small{flex-basis:100%;order:1}
th small{font-weight:400}
}
`;
