import type { Config } from "@netlify/functions";
import { json } from "../lib/http.mts";
import { wall } from "../lib/store.mts";

export default async () => {
  try {
    return json({ state: "ok", ...(await wall()) }, 200, { "cache-control": "public, max-age=30" });
  } catch (err) {
    console.error("wall failed", err);
    return json({ state: "error" }, 500);
  }
};

export const config: Config = { path: "/api/wall", method: "GET" };
