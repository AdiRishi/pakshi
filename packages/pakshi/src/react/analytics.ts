/** Call after the visitor chooses whether to connect visits and sign-ins on this site. */
export async function setAnalyticsConsent(choice: "allow" | "withdraw") {
  const response = await fetch("/pakshi/visit/consent", {
    method: "POST",
    body: choice,
    referrerPolicy: "no-referrer",
    redirect: "error",
    keepalive: true,
  });
  if (response.status !== 204) throw new Error("Could not save the analytics choice.");
}
