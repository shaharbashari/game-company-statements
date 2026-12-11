import { organizations, statements, games, status, topics } from "../lib/data";
import type { APIRoute } from "astro";

export const GET: APIRoute = () => new Response(JSON.stringify({
  organizations,
  statements: statements.map((s) => s.status === "edited" || s.status === "retracted"
    ? { id: s.id, organizationId: s.organizationId, sourceUrl: s.sourceUrl, status: s.status, history: s.history }
    : s),
  games, status, topics,
}, null, 2), { headers: { "Content-Type": "application/json; charset=utf-8" } });
