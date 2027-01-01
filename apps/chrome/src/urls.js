// A Chrome host permission covers every port. Check the exact origin again
// before handing a URL or memo to the web session.
export function destination(value) {
  try {
    const u = new URL(value);
    if (
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(u.hostname))) &&
      !u.hostname.includes("*") &&
      !u.username &&
      !u.password &&
      u.pathname === "/" &&
      !u.search &&
      !u.hash
    )
      return u.origin;
  } catch {}
  return null;
}

export function permission(origin) {
  const url = new URL(origin);
  return { origins: [url.protocol + "//" + url.hostname + "/*"] };
}

export function pageURL(value, origin) {
  try {
    const u = new URL(value);
    u.hash = "";
    if (
      !["https:", "http:"].includes(u.protocol) ||
      u.origin === origin ||
      u.port ||
      u.username ||
      u.password ||
      u.href.length > 2048 ||
      /^(localhost|127\..*|\[::1\])$/.test(u.hostname)
    )
      return null;
    for (const key of u.searchParams.keys()) {
      if (
        /token|password|signature|secret|^key$|^auth|^x-amz-|^code$/i.test(key)
      )
        return null;
    }
    return u.href;
  } catch {
    return null;
  }
}
