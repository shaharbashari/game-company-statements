import { z } from "zod";

export const safeUrl = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443");
}, "Only credential-free HTTPS URLs are allowed");
const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const instant = z.iso.datetime();
const qid = z.string().regex(/^Q[1-9]\d*$/);

export const sourceSchema = z.object({
  id,
  name: z.string().min(2).max(150),
  url: safeUrl,
  provenance: safeUrl,
  identityStatus: z.enum(["seed", "cross-checked"]),
  note: z.string().max(500),
  wikidataId: qid.optional(),
});
export const organizationSchema = sourceSchema.extend({
  verifiedAt: instant,
});
export const statementSchema = z.object({
  id,
  organizationId: id,
  sourceId: z.string().min(1),
  sourceUrl: safeUrl,
  sourceType: z.enum(["website", "bluesky"]),
  language: z.literal("en"),
  quote: z.string().min(10).max(700),
  context: z.string().min(10).max(1600),
  attributionEvidence: safeUrl,
  attribution: z.string().min(1).max(400),
  topicIds: z.array(id).min(1),
  publishedAt: instant.nullable(),
  firstVerifiedAt: instant,
  lastCheckedAt: instant,
  lastVerifiedAt: instant,
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(["verified", "unavailable", "edited", "retracted"]),
  ruleVersion: z.literal(1),
  history: z.array(z.object({
    at: instant,
    status: z.enum(["verified", "unavailable", "edited", "retracted"]),
  })),
}).refine((s) => s.context.includes(s.quote), "Quote must occur verbatim in context");
export const gameSchema = z.object({
  id: z.string().regex(/^(?:Q[1-9]\d*|game-[a-f0-9]{24})$/),
  title: z.string().min(1).max(300),
  credits: z.array(z.object({
    organizationId: id,
    role: z.enum(["developer", "publisher"]),
    evidence: safeUrl,
  })).min(1),
});
export const sourceStatusSchema = z.object({
  lastAttempt: instant,
  lastSuccess: instant.nullable(),
  state: z.enum(["ok", "partial", "error", "skipped"]),
  message: z.string().max(1000),
  pendingUrls: z.array(safeUrl).max(200),
  visitedUrls: z.array(safeUrl).max(2000),
  blueskyDid: z.string().regex(/^did:[a-z]+:[A-Za-z0-9._:%-]+$/).optional(),
  blueskyCursor: z.string().max(2000).optional(),
  blueskyLastSuccess: instant.optional(),
});
export const statusSchema = z.object({
  lastAttempt: instant.nullable(),
  lastSuccessfulCollection: instant.nullable(),
  dataRevision: z.string(),
  discoveryOffset: z.number().int().nonnegative(),
  sources: z.record(z.string(), sourceStatusSchema),
  gaps: z.array(z.string()),
});
export const topicSchema = z.object({ id, label: z.string(), pattern: z.string() });

export type Source = z.infer<typeof sourceSchema>;
export type Organization = z.infer<typeof organizationSchema>;
export type Statement = z.infer<typeof statementSchema>;
export type Game = z.infer<typeof gameSchema>;
export type Status = z.infer<typeof statusSchema>;
export type Topic = z.infer<typeof topicSchema>;
export type SourceStatus = z.infer<typeof sourceStatusSchema>;

export function validateRelations(organizations: Organization[], statements: Statement[], games: Game[], topics: Topic[]) {
  for (const [label, rows] of [["organizations", organizations], ["statements", statements], ["games", games], ["topics", topics]] as const) {
    if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new Error(`Duplicate ${label} IDs`);
  }
  const orgIds = new Set(organizations.map((o) => o.id));
  const topicIds = new Set(topics.map((t) => t.id));
  for (const statement of statements) {
    if (!orgIds.has(statement.organizationId)) throw new Error("Statement has an unknown organization");
    if (statement.topicIds.some((t) => !topicIds.has(t))) throw new Error("Statement has an unknown topic");
    if (statement.firstVerifiedAt > statement.lastVerifiedAt || statement.lastVerifiedAt > statement.lastCheckedAt) {
      throw new Error("Statement verification dates are out of order");
    }
  }
  for (const game of games) {
    if (game.credits.some((c) => !orgIds.has(c.organizationId))) throw new Error("Game has an unknown organization");
  }
}
