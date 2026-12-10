import { createHash } from "node:crypto";

export const YEAR = 2026;

const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

export function cleanLogin(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const value = decodeURIComponent(String(raw)).trim().replace(/^@/, "");
  return LOGIN_RE.test(value) ? value : null;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function hashIp(ip: string | undefined): string {
  const salt = process.env.RECEIPTS_SALT || process.env.SITE_ID || "open-source-receipts";
  return createHash("sha256").update(`${salt}:${ip || "unknown"}`).digest("hex");
}

export function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}
