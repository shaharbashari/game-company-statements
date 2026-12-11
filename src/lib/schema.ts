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
  kind: z.enum(["studio", "industry-network", "industry-service"]).optional(),
  note: z.string().max(500),
  wikidataId: qid.optional(),
  officialDomains: z.array(z.string().regex(/^[a-z0-9.-]+$/)).max(10).optional(),
  seedUrls: safeUrl.array().max(100).optional(),
});
export const organizationSchema = sourceSchema.omit({ officialDomains: true, seedUrls: true }).extend({
  verifiedAt: instant,
});
export const statementSchema = z.object({
  id,
  organizationId: id,
  sourceId: z.string().min(1),
  sourceUrl: safeUrl,
  sourceType: z.enum(["website", "bluesky", "event"]),
  eventName: z.string().max(200).optional(),
  speakerRole: z.string().max(400).optional(),
  corroboratingSources: safeUrl.array().max(10).optional(),
  recordOrigin: z.enum(["collector", "curated"]),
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
}).refine((s) => s.context.includes(s.quote), "Quote must occur verbatim in context")
  .superRefine((s, context) => {
    if (s.sourceType === "event" && (!s.eventName || !s.speakerRole)) {
      context.addIssue({ code: "custom", message: "Event statements require an event name and speaker role" });
    }
  });
export const gameSchema = z.object({
  id: z.string().regex(/^(?:Q[1-9]\d*|game-[a-f0-9]{24})$/),
  title: z.string().min(1).max(300),
  credits: z.array(z.object({
    organizationId: id,
    role: z.enum(["developer", "publisher", "supporter"]),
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
  const statementKeys = new Set<string>();
  for (const statement of statements) {
    const key = `${statement.organizationId}:${statement.sourceId}:${statement.quote}`;
    if (statementKeys.has(key)) throw new Error("Duplicate source statement");
    statementKeys.add(key);
    if (!orgIds.has(statement.organizationId)) throw new Error("Statement has an unknown organization");
    if (new Set(statement.topicIds).size !== statement.topicIds.length) throw new Error("Statement has duplicate topic labels");
    if (statement.topicIds.some((t) => !topicIds.has(t))) throw new Error("Statement has an unknown topic");
    if (statement.corroboratingSources && new Set(statement.corroboratingSources).size !== statement.corroboratingSources.length) {
      throw new Error("Statement has duplicate corroborating sources");
    }
    if (statement.firstVerifiedAt > statement.lastVerifiedAt || statement.lastVerifiedAt > statement.lastCheckedAt) {
      throw new Error("Statement verification dates are out of order");
    }
  }
  for (const game of games) {
    if (game.credits.some((c) => !orgIds.has(c.organizationId))) throw new Error("Game has an unknown organization");
    if (new Set(game.credits.map((c) => `${c.organizationId}:${c.role}`)).size !== game.credits.length) {
      throw new Error("Game has duplicate organization/role relationships");
    }
  }
}
