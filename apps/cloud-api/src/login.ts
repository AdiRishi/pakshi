import type { SessionScope } from "@repo/cloud-contract";

const permissions: Record<SessionScope, string> = {
  "projects.create": "Create a project in this organization",
  "source.read": "Read source and build history",
  "source.write": "Upload source and builds",
  publish: "Publish to production",
  diagnose: "Look into problems of the live site, including enquiries and purchases",
  manage: "Change project roles and domains, download all of its data, and delete the project",
  staff: "Use my current Studio permissions",
  "organizations.manage": "Manage organization members and create organizations",
  "credentials.manage": "Issue and revoke CI credentials",
};

const routine: SessionScope[] = [
  "projects.create",
  "source.read",
  "source.write",
  "publish",
  "diagnose",
];

export function loginPage() {
  const nonce = crypto.randomUUID();
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in to Pakshi Cloud</title>
<style nonce="${nonce}">
  *{box-sizing:border-box}
  [hidden]{display:none!important}
  body{margin:0;background:#f3f6f5;color:#0a2627;font:1rem/1.5 Inter,system-ui,sans-serif}
  main{max-width:32rem;margin:clamp(1rem,9vh,6rem) auto;padding:1.5rem}
  header{display:flex;align-items:center;justify-content:space-between;color:#003b3c;font-weight:700}
  section{background:white;border:1px solid #e0e7e5;border-radius:.75rem;padding:clamp(1rem,4vw,1.75rem);margin:1rem 0}
  h1{font-size:1.5rem;line-height:1.25;letter-spacing:-.03em;margin:0 0 .75rem}
  p{margin:.5rem 0 1rem;overflow-wrap:anywhere}
  label{display:block;font-weight:500;margin-bottom:1rem}
  input,select,button{font:inherit;padding:.6rem .75rem;border-radius:.375rem}
  input:not([type=checkbox]),select{display:block;width:100%;margin-top:.35rem;border:1px solid #81938f;background:white;color:inherit}
  input[type=checkbox]{width:1.1rem;height:1.1rem;vertical-align:middle;margin:0 .6rem 0 0;accent-color:#006b51}
  button{background:#003b3c;color:white;border:0;cursor:pointer;font-weight:600}
  button:hover{background:#0a4c4c}
  button:disabled{opacity:.65;cursor:wait}
  :focus-visible{outline:2px solid #006b51;outline-offset:3px}
  .secondary{background:none;color:#006b51;font-size:.93rem}
  .secondary:hover{background:#e2f8f0}
  #email,#environment,small{color:#536869;font-size:.9rem}
  #code{font-family:monospace;font-size:1.25rem;text-transform:uppercase;letter-spacing:.1em}
  #warning{font-size:.93rem;background:#fff2e8;color:#823801;padding:.8rem;border-radius:.4rem}
  #error{color:#b3261e;margin:1rem 0 0}
  #error:empty{display:none}
  #scopes label{margin-bottom:.75rem}
  #scopes{margin:1.2rem 0}
</style>
</head>
<body>
<main>
<header>Pakshi Cloud<button id="out" class="secondary" hidden>Sign out</button></header>
<section>
<noscript>Enable JavaScript to sign in.</noscript>
<p id="email" hidden></p>
<form id="signin" method="post" hidden>
<h1 id="title">Sign in</h1>
<p id="offer" hidden></p>
<label id="address">Email<input name="email" type="email" autocomplete="username" required></label>
<label id="name" hidden>Your name<input name="name" autocomplete="name" maxlength="128"></label>
<label id="secret">Password<input name="password" type="password" autocomplete="current-password" required minlength="12" maxlength="128">
<small id="policy" hidden>Use 12 to 128 characters.</small></label>
<button id="submit">Sign in</button>
</form>
<form id="pair" method="post" hidden>
<h1>Connect the CLI</h1>
<p>Run <code>pakshi login</code> and enter the code in your terminal. Only approve a login you started yourself.</p>
<label>Pairing code<input id="code" name="code" autocomplete="one-time-code" autocapitalize="characters" required></label>
<button>Review permissions</button>
</form>
<form id="review" method="post" hidden>
<h1>Choose CLI permissions</h1>
<p id="duration"></p>
<label id="target">Project<select id="choice" required></select></label>
<p id="environment"></p>
<div id="scopes"></div>
<p id="warning" hidden>Publishing lets anyone with this session change the live site, read new visitor submissions and use secrets available to site code.</p>
<button>Approve login</button>
<button id="deny" type="button" class="secondary">Deny</button>
</form>
<div id="done" hidden><h1 id="result"></h1><p>You can close this tab and return to your terminal.</p></div>
<p id="error" role="alert"></p>
</section>
</main>
<script nonce="${nonce}">
const byId = id => document.getElementById(id);
const opened = () => new URLSearchParams(location.hash.slice(1));
const [invite, reset] = ["invite", "reset"].map(kind => opened().get(kind));
history.replaceState(null, "", location.pathname);
addEventListener("hashchange", () => {
  if (opened().has("invite") || opened().has("reset")) location.reload();
});
const labels = ${JSON.stringify(permissions)};
const routine = ${JSON.stringify(routine)};
const choice = byId("choice");
let options = [];
let code;
let place;
function show(step) {
  for (const id of ["signin", "pair", "review", "done"]) byId(id).hidden = step !== id;
  byId("error").textContent = "";
  byId(step).querySelector("input:not(:disabled),select:not(:disabled),button")?.focus();
}
async function api(path, body, method = body ? "POST" : "GET") {
  const response = await fetch("/cloud/auth/" + path, {
    method, headers: {"Content-Type":"application/json"}, body: JSON.stringify(body), redirect: "error"
  });
  if (!response.ok) {
    if (response.status === 401 && method === "GET") return null;
    if (response.status === 401) throw new Error("Check your email and password.");
    if (response.status === 429) throw new Error("Too many attempts. Wait a minute and try again.");
    throw new Error(await response.text() || "Sign-in failed. Try again.");
  }
  if (response.status !== 204) return response.json();
}
function action(id, run) {
  const element = byId(id);
  element.addEventListener(element.tagName === "FORM" ? "submit" : "click", async event => {
    event.preventDefault();
    const button = event.submitter || element;
    button.disabled = true;
    byId("error").textContent = "";
    try { await run(); }
    catch (error) { byId("error").textContent = error.message; }
    finally { button.disabled = false; }
  });
}
function signedIn(user) {
  byId("email").textContent = user.email;
  byId("email").hidden = byId("out").hidden = false;
  show("pair");
}
function select() {
  const target = options[choice.selectedIndex];
  byId("scopes").replaceChildren();
  byId("warning").hidden = true;
  byId("environment").textContent = "";
  if (!target) return;
  const {project, scopes} = target;
  if (!project) byId("environment").textContent = "These permissions apply to the project you create.";
  for (const scope of scopes) {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.name = "scope";
    box.value = scope;
    box.checked = routine.includes(scope);
    if (scope === "publish") byId("warning").hidden = false;
    if (scope === "projects.create") box.onchange = () => {
      for (const other of byId("scopes").querySelectorAll("input")) {
        if (other !== box && other.value !== "organizations.manage") other.disabled = !box.checked;
      }
    };
    label.append(box, labels[scope]);
    byId("scopes").append(label);
  }
}
action("signin", async () => {
  const form = new FormData(byId("signin"));
  const password = form.get("password");
  if (reset) await api("password", {email: form.get("email"), token: reset, password}, "PUT");
  const user = invite
    ? await api("accept", {token: invite, name: form.get("name") ?? undefined, password: password ?? undefined})
    : await api("session", {email: form.get("email"), password});
  byId("signin").reset();
  signedIn(user);
  if (place) byId("email").append(". You joined " + place + ".");
});
action("out", async () => { await api("session", {}, "DELETE"); location.reload(); });
action("pair", async () => {
  code = byId("code").value.trim();
  const {choices, destinations, readOnly} = await api("review", {code});
  options = [...choices, ...destinations];
  byId("duration").textContent = (readOnly ? "Read-only access" : "Access") + " lasts seven days. The CLI can list your projects and organizations.";
  choice.replaceChildren();
  for (const item of options) {
    const title = item.project ? item.project + " (" + item.role + ")" :
      "New project in " + (item.personal ? "my personal organization" : item.organization);
    choice.add(new Option(title, String(choice.length)));
  }
  choice.disabled = byId("target").hidden = !options.length;
  if (options.length > 1) {
    choice.add(new Option("Select a project or organization", ""), 0);
    choice.selectedIndex = 0;
    options.unshift(null);
  }
  select();
  show("review");
});
choice.onchange = select;
function finish(message) {
  byId("result").textContent = message;
  show("done");
}
action("review", async () => {
  const target = options[choice.selectedIndex];
  const scopes = new FormData(byId("review")).getAll("scope");
  await api("approve", {code, project: target?.project ?? null, organization: target?.organization ?? null, scopes});
  finish("CLI signed in");
});
action("deny", async () => { await api("deny", {code}); finish("Login denied"); });
function fail(error) { byId("error").textContent = error.message; }
async function openInvitation() {
  const [offer, user] = await Promise.all([api("invitation", {token: invite}), api("session")]);
  const {name, password} = byId("signin").elements;
  const own = user?.email === offer.email;
  byId("address").hidden = byId("signin").elements.email.disabled = true;
  byId("secret").hidden = password.disabled = own;
  byId("name").hidden = name.disabled = offer.existing;
  byId("policy").hidden = offer.existing;
  name.required = !offer.existing;
  password.autocomplete = offer.existing ? "current-password" : "new-password";
  const shared = offer.organization?.startsWith("personal-") ? null : offer.organization;
  place = offer.project ?? shared;
  byId("title").textContent = "Join " + (place ?? "Pakshi Cloud");
  byId("offer").textContent = "This invitation is for " + offer.email + (offer.role ? ", with the role " + offer.role : "") + "." +
    (own ? "" : offer.existing ? " Enter the password of that Pakshi Cloud account." : " Choose a name and a password for your account.");
  byId("offer").hidden = false;
  byId("submit").textContent = offer.existing ? "Accept" : "Create your account";
  show("signin");
}
function openReset() {
  byId("title").textContent = "Choose a new password";
  byId("offer").textContent = "Enter the email address of your account.";
  byId("offer").hidden = byId("policy").hidden = false;
  byId("signin").elements.password.autocomplete = "new-password";
  byId("submit").textContent = "Change password";
  show("signin");
}
if (invite) openInvitation().catch(fail);
else if (reset) openReset();
else api("session").then(user => user ? signedIn(user) : show("signin")).catch(fail);
</script>
</body>
</html>`;
  return new Response(page, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    },
  });
}
