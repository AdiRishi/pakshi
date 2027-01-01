import { formInputs } from "@repo/definition/wire";

import { inLanguageOfPage } from "./offline.ts";

type Verify = (mount: HTMLElement, action: string, checking: string) => Promise<string>;
declare global {
  interface Window {
    pakshiVerify?: Verify;
  }
}

let loading: Promise<Verify> | undefined;
function load() {
  if (window.pakshiVerify) return Promise.resolve(window.pakshiVerify);
  return (loading ??= new Promise<Verify>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/pakshi/turnstile.js";
    script.nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
    const failed = () => {
      clearTimeout(timer);
      script.remove();
      loading = undefined;
      reject(new Error("Verification could not load."));
    };
    const timer = setTimeout(failed, 10000);
    script.onerror = failed;
    script.onload = () => {
      clearTimeout(timer);
      if (window.pakshiVerify) resolve(window.pakshiVerify);
      else failed();
    };
    document.head.append(script);
  }));
}

export async function addProof(body: FormData, mount: HTMLElement, action: string) {
  const say = inLanguageOfPage();
  try {
    const verify = await load();
    body.set(formInputs.turnstile, await verify(mount, action, say("checking")));
    return null;
  } catch {
    return { ok: false, code: "failed", message: say("unavailable"), fields: {} } as const;
  }
}
