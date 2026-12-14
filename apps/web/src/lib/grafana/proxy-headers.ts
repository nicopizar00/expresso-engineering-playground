export function stripGrafanaCredentials(headers: Headers): Headers {
  const forwarded = new Headers(headers);
  forwarded.delete("cookie");
  forwarded.delete("authorization");
  return forwarded;
}

export function isBlockedGrafanaPath(pathname: string): boolean {
  try {
    return /^\/grafana\/(?:login|logout)\/*$/i.test(
      decodeURIComponent(pathname),
    );
  } catch {
    return false;
  }
}
