/** Shared by plain HTML, account pages and React. No visitor text is interpolated into this script. */
export const turnstileScript = `
(() => {
  if (window.pakshiVerify) return;
  const nonce = document.currentScript.nonce;
  let loading;
  function load() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        loading = undefined;
        reject();
      };
      const timer = setTimeout(fail, 12000);
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.nonce = nonce;
      script.onerror = fail;
      script.onload = () => {
        clearTimeout(timer);
        if (window.turnstile) resolve(window.turnstile);
        else fail();
      };
      document.head.append(script);
    });
    return loading;
  }

  window.pakshiVerify = async (mount, action, checking) => {
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    const panel = document.createElement("div");
    mount.append(status, panel);
    status.textContent = checking;
    let api, id, timer;
    try {
      const reply = await fetch("/pakshi/turnstile", { signal: AbortSignal.timeout(10000) });
      if (!reply.ok) throw new Error();
      const { sitekey } = await reply.json();
      if (sitekey === "local") return "local-" + action;
      api = await load();
      return await new Promise((resolve, reject) => {
        const failed = () => { reject(); return true; };
        timer = setTimeout(failed, 300000);
        id = api.render(panel, {
          sitekey, action, appearance: "interaction-only", execution: "execute",
          "response-field": false, retry: "never", "refresh-expired": "manual",
          callback: resolve, "error-callback": failed, "expired-callback": failed,
          "timeout-callback": failed, "unsupported-callback": failed
        });
        api.execute(id);
      });
    } finally {
      clearTimeout(timer);
      if (id !== undefined) api.remove(id);
      status.remove();
      panel.remove();
    }
  };

  const sending = new WeakSet();
  document.addEventListener("submit", async event => {
    const form = event.target;
    const mount = form.querySelector("[data-pakshi-verify]");
    if (!mount || event.defaultPrevented) return;
    event.preventDefault();
    if (sending.has(form)) return;
    sending.add(form);
    const { pakshiVerify, checking, unavailable, uncertain } = mount.dataset;
    const error = mount.querySelector("[role=alert]");
    error.textContent = "";
    let submitted = false;
    try {
      const token = await window.pakshiVerify(mount, pakshiVerify, checking);
      if (mount.hasAttribute("data-native")) {
        form.addEventListener("formdata", e => e.formData.set("pakshi.turnstile", token), {once:true});
        HTMLFormElement.prototype.submit.call(form);
        return;
      }
      const body = new FormData(form, event.submitter);
      body.set("pakshi.turnstile", token);
      submitted = true;
      const reply = await fetch(form.action, {method:"POST", body, headers:{Accept:"application/json"}});
      const result = await reply.json();
      if (result.sent) {
        form.replaceChildren(document.createTextNode(result.thanks || mount.dataset.thanks));
      } else error.textContent = result.message;
    } catch {
      error.textContent = submitted ? uncertain : unavailable;
    } finally {
      sending.delete(form);
    }
  });
})();`;
