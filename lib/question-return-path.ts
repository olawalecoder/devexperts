// Only return to a question on this site; never accept an external redirect.
export function questionReturnPath(search: string): string {
  const target = new URLSearchParams(search).get("callbackUrl");
  return target && /^\/questions\/[a-f0-9]{24}$/i.test(target) ? target : "/";
}
