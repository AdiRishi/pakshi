const prefix = "#invite=";

/** Removes the token from the address bar and history before anything else can read or share it. */
export function takeInvitation() {
  if (!location.hash.startsWith(prefix)) return;
  const token = decodeURIComponent(location.hash.slice(prefix.length));
  history.replaceState(null, "", location.pathname + location.search);
  return token;
}
