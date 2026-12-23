import type { PaymentRequest } from "@pakshi/payment-service";

export interface Checkout extends Pick<
  PaymentRequest,
  "title" | "amount" | "currency" | "returnUrl"
> {
  readonly status: "open" | "processing" | "paid" | "cancelled" | "declined";
}

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

function trustedOrigin(value: string) {
  const url = new URL(value);
  const local =
    url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.href !== url.origin + "/") {
    throw new Error("Expected a trusted HTTPS or local origin.");
  }
  return url.origin;
}

export function endpoints(config: { origin: string; siteOrigin: string; basePath?: string }) {
  const origin = trustedOrigin(config.origin);
  const site = trustedOrigin(config.siteOrigin);
  const path = config.basePath ?? "/";
  if (origin === site || !/^\/(?:[\w-]+\/)*[\w-]*$/u.test(path)) {
    throw new Error("Test checkout needs its own host and a valid path prefix.");
  }
  const checkout = origin + (path.endsWith("/") ? path : path + "/") + "test-payments/";
  return {
    origin,
    checkout,
    token(request: Request) {
      if (!request.url.startsWith(checkout)) return null;
      const token = request.url.slice(checkout.length);
      return /^[a-f0-9]{64}$/u.test(token) ? token : null;
    },
    returnToSite(value: string) {
      const url = URL.parse(value);
      if (!url || url.origin !== site || url.username || url.password) return null;
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
    },
  };
}

export async function decision(request: Request, origin: string) {
  if (request.headers.get("Origin") !== origin) {
    return new Response(null, { status: 403, headers: privateHeaders });
  }
  const type = request.headers.get("Content-Type")?.split(";", 1)[0];
  if (type !== "application/x-www-form-urlencoded" || !request.body) {
    return new Response(null, { status: 415, headers: privateHeaders });
  }
  let body = "";
  for await (const chunk of request.body) {
    if (body.length + chunk.byteLength > "decision=cancel".length) {
      return new Response(null, { status: 413, headers: privateHeaders });
    }
    body += String.fromCharCode(...chunk);
  }
  if (body === "decision=pay") return "pay";
  if (body === "decision=cancel") return "cancel";
  return new Response(null, { status: 400, headers: privateHeaders });
}

function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function money({ amount, currency }: Checkout) {
  const format = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 0;
  const scale = 10n ** BigInt(digits);
  const units = BigInt(amount);
  // Dividing a large amount as a floating-point number can lose the last penny.
  return format
    .formatToParts(units / scale)
    .map(({ type, value }) => {
      if (type === "fraction") return (units % scale).toString().padStart(digits, "0");
      return value === currency ? "" : value;
    })
    .join("")
    .trim();
}

const headings = {
  open: "Test payment",
  processing: "Payment processing",
  paid: "Payment complete",
  cancelled: "Payment cancelled",
  declined: "Payment declined",
};

export function checkoutPage(merchant: string, row: Checkout, location: string) {
  const title = headings[row.status];
  const action =
    row.status === "open"
      ? `<form method="post">
        <button type="submit" name="decision" value="pay">Simulate payment</button>
        <button type="submit" name="decision" value="cancel">Cancel</button>
      </form>`
      : `<a href="${escape(location)}">Return to site</a>`;
  const nonce = crypto.randomUUID();
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Pakshi</title>
<script nonce="${nonce}">
addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});
</script>
<style nonce="${nonce}">
* { box-sizing: border-box }
body {
  margin: 0; padding: 1rem; min-height: 100svh; display: grid; place-items: center;
  background: #f3f6f5; color: #0a2627; font: 1rem/1.5 Inter, ui-sans-serif, system-ui, sans-serif;
}
main {
  --padding: clamp(1rem, 5vw, 1.5rem);
  width: min(100%, 26rem); min-width: 0; overflow-wrap: anywhere;
  border-radius: 1rem; background: white; box-shadow: 0 0 0 1px #0a262712, 0 12px 32px -8px #0a262721;
}
header { padding: var(--padding); background: #003b3c; color: white; border-radius: 1rem 1rem 0 0 }
.brand { display: flex; gap: .5rem; align-items: center; font-weight: 650; color: #03e9b1 }
h1 { font-size: 1.75rem; line-height: 1.2; letter-spacing: -.04em; margin: 1.25rem 0 .375rem }
p { margin: 0; color: #e2f8f0; font-size: .9375rem; text-wrap: balance }
dl { display: grid; grid-template-columns: auto 1fr; gap: .875rem 1rem; padding: var(--padding); margin: 0 }
dt { color: #536869 }
dd { text-align: right; font-weight: 550; margin: 0; min-width: 0 }
.total {
  border-top: 1px dashed #81938f; padding: var(--padding);
  display: flex; flex-wrap: wrap; align-items: baseline; gap: .375rem 1rem;
}
strong { margin-left: auto; text-align: right; font-size: clamp(1.375rem, 7vw, 1.75rem); line-height: 1.2; letter-spacing: -.04em }
small { font-size: .875rem; font-weight: 550; letter-spacing: normal; color: #536869 }
footer { padding: 0 var(--padding) 1rem }
a, button {
  display: block; padding: .75rem 1rem; width: 100%; font: inherit; font-weight: 600;
  border: none; background: #003b3c; color: white; border-radius: .625rem;
  cursor: pointer; text-align: center; text-decoration: none;
}
a:hover, button:hover { background: #0a4c4c }
button[value=cancel] { background: transparent; color: #003b3c; margin-top: .375rem }
button[value=cancel]:hover { background: #f3f6f5 }
:focus-visible { outline: 2px solid #006b51; outline-offset: 3px }
</style>
</head>
<body>
<main>
  <header>
    <div class="brand">
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
        <path d="M8 3h8m-6 0v6L4 18a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-6-9V3"/>
        <path d="M7 14c4-2 6 2 10 0"/>
      </svg>
      Pakshi
    </div>
    <h1>${title}</h1>
    <p>This payment is simulated. You won't be charged.</p>
  </header>
  <dl>
    <dt>Merchant</dt><dd><bdi>${escape(merchant)}</bdi></dd>
    <dt>Item</dt><dd><bdi>${escape(row.title)}</bdi></dd>
  </dl>
  <div class="total">Total <strong>${money(row)} <small>${row.currency}</small></strong></div>
  <footer>${action}</footer>
</main>
</body>
</html>`;
  return new Response(html, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${new URL(location).origin}`,
      // A no-referrer policy would also omit the origin of the form POST.
      "Referrer-Policy": row.status === "open" ? "strict-origin" : "no-referrer",
      "X-Frame-Options": "DENY",
    },
  });
}
