// Yıl özeti rotalarının API okuması: isteği yapanın çerezi olduğu gibi geçer, yetkiyi API denetler.
const apiBase = () => (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080").replace(/\/$/, "");

export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function apiReader(request: Request) {
  const headers = { cookie: request.headers.get("cookie") ?? "" };
  return (path: string) => fetch(`${apiBase()}${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(15_000) });
}
