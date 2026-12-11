import { createHash } from "node:crypto";
import { load } from "cheerio";
import { z } from "zod";
import type { Source, Statement, Topic, Game } from "../../src/lib/schema";

export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
const words = (value: string) => value.split(/\s+/).length;
const ambiguous = /\b(?:not|never|no|said|says|according|quoted?|reportedly|allegedly|sarcasm|satire|jok(?:e|ing)|personally|personal|my|I|if|unless|however|but|example|hypothetical|retract(?:ed|ion)?|withdraw(?:n)?)\b|n['’]t\b|["“”«»]/i;
const region = /\b(?:palestin(?:e|ian|ians)|gaza|israel(?:i)?)\b/i;

export interface Extracted {
  quote: string;
  context: string;
  topicIds: string[];
}

export function qualify(text: string, topics: Topic[], language: string, organizational: boolean): Extracted | null {
  if (!organizational || !/^en(?:-|$)/i.test(language) || !region.test(text) || ambiguous.test(text)) return null;
  if (words(text) > 80 || text.length > 1200) return null;
  const topicIds = topics.filter((t) => new RegExp(t.pattern, "i").test(text)).map((t) => t.id);
  if (!topicIds.length) return null;
  const sentences = text.match(/[^.!?]+[.!?]?/g) ?? [text];
  const quote = sentences.map((s) => s.trim()).find((s) => topics.some((t) => new RegExp(t.pattern, "i").test(s)));
  if (!quote || words(quote) > 50 || quote.length > 700) return null;
  return { quote, context: text, topicIds };
}

export function parsePage(html: string, url: string, source: Source, topics: Topic[]) {
  const $ = load(html);
  const language = $("html").attr("lang") ?? "";
  const companyName = source.name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const officialHostname = new URL(source.url).hostname.replace(/^www\./, "").split(".")[0].replace(/[^a-z0-9]/g, "");
  const sourceHostname = new URL(url).hostname;
  const identity = (
    normalize($("title").text()).toLowerCase().includes(source.name.toLowerCase())
    && normalize($("body").text()).toLowerCase().includes(source.name.toLowerCase())
  ) || (
    sourceHostname === new URL(source.url).hostname || Boolean(source.officialDomains?.includes(sourceHostname))
  ) && officialHostname === companyName
    && normalize($("body").text()).toLowerCase().includes(source.name.toLowerCase());
  const links = $("a[href]").toArray().flatMap((a) => {
    try { return [new URL($(a).attr("href")!, url).href.split("#")[0]]; } catch { return []; }
  });
  const feedLinks = $('link[rel="alternate"][href]').toArray().flatMap((a) => {
    try { return [new URL($(a).attr("href")!, url).href]; } catch { return []; }
  });
  const bluesky = links.find((l) => /^https:\/\/bsky\.app\/profile\/[^/?#]+\/?$/.test(l));
  const date = $('meta[property="article:published_time"]').attr("content");
  const publishedAt = date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : null;
  $("script,style,nav,footer,header,aside,blockquote,q,[role=comment],.comments").remove();
  const container = $("article").first().length ? $("article").first() : $("main").first();
  const paragraphs = container.find("p").toArray().map((p) => normalize($(p).text())).filter(Boolean);
  const entries = paragraphs.flatMap((paragraph, index) => {
    const context = paragraphs.slice(Math.max(0, index - 1), index + 2).join("\n");
    const result = qualify(context, topics, language, identity);
    return result && paragraph.includes(result.quote) ? [result] : [];
  });
  return { identity, links: [...new Set(links)], feedLinks, bluesky, entries, publishedAt, language };
}

export function feedArticleUrls(xml: string, feedUrl: string) {
  const $ = load(xml, { xml: true });
  if (!$("rss, feed").length) throw new Error("Unsupported feed format");
  return $("item > link, entry > link").toArray().flatMap((element) => {
    const node = $(element);
    if (node.attr("rel") && node.attr("rel") !== "alternate") return [];
    const target = node.attr("href") ?? node.text().trim();
    try { return [new URL(target, feedUrl).href]; }
    catch { console.warn("Feed contained an invalid article URL; skipped"); return []; }
  });
}

export function makeStatement(source: Source, entry: Extracted, sourceUrl: string, now: string, options: {
  sourceId?: string; sourceType?: "website" | "bluesky"; publishedAt?: string | null;
} = {}): Statement {
  const sourceId = options.sourceId ?? sourceUrl;
  return {
    id: `s-${hash(`${source.id}\n${sourceId}\n${entry.quote}`).slice(0, 24)}`,
    organizationId: source.id,
    sourceId,
    sourceUrl,
    sourceType: options.sourceType ?? "website",
    recordOrigin: "collector",
    language: "en",
    quote: entry.quote,
    context: entry.context,
    attributionEvidence: source.url,
    attribution: "Explicit first-person organizational statement from a company-controlled channel linked by its official website.",
    topicIds: entry.topicIds,
    publishedAt: options.publishedAt ?? null,
    firstVerifiedAt: now,
    lastVerifiedAt: now,
    lastCheckedAt: now,
    contentHash: hash(entry.context),
    status: "verified",
    ruleVersion: 1,
    history: [{ at: now, status: "verified" }],
  };
}

export function mergeStatement(existing: Statement[], incoming: Statement) {
  const index = existing.findIndex((s) => s.id === incoming.id);
  if (index < 0) existing.push(incoming);
  else {
    const old = existing[index];
    existing[index] = {
      ...incoming,
      firstVerifiedAt: old.firstVerifiedAt,
      history: old.status === incoming.status ? old.history : [...old.history, { at: incoming.lastCheckedAt, status: incoming.status }],
    };
  }
}

export function setStatus(statement: Statement, status: Statement["status"], now: string) {
  statement.lastCheckedAt = now;
  if (statement.status !== status) statement.history.push({ at: now, status });
  statement.status = status;
}

export function reconcilePage(statements: Statement[], url: string, entries: Statement[], now: string) {
  for (const existing of statements.filter((s) => s.sourceUrl === url && s.sourceType === "website" && s.recordOrigin === "collector")) {
    if (!entries.some((s) => s.id === existing.id)) setStatus(existing, "edited", now);
  }
  for (const statement of entries) mergeStatement(statements, statement);
}

const creditedOrganization = z.object({ "@type": z.literal("Organization"), name: z.string() });
const structuredGame = z.object({
  "@type": z.literal("VideoGame"),
  name: z.string().min(1).max(300),
  url: z.url(),
  developer: creditedOrganization.optional(),
  publisher: creditedOrganization.optional(),
});

export function officialGameCredits(html: string, pageUrl: string, source: Source, games: Game[]) {
  const $ = load(html);
  for (const element of $('script[type="application/ld+json"]').toArray()) {
    let value: unknown;
    try { value = JSON.parse($(element).text()); }
    catch { console.warn(`Invalid structured catalog data on ${source.id}; skipped`); continue; }
    const graph = z.object({ "@graph": z.array(z.unknown()) }).safeParse(value);
    const entries = graph.success ? graph.data["@graph"] : Array.isArray(value) ? value : [value];
    for (const entry of entries) {
      const parsed = structuredGame.safeParse(entry);
      if (!parsed.success) continue;
      const game = parsed.data;
      const url = new URL(game.url);
      if (url.protocol !== "https:" || url.hostname !== new URL(source.url).hostname) continue;
      const credits = (["developer", "publisher"] as const).flatMap((role) =>
        game[role]?.name.toLowerCase() === source.name.toLowerCase()
          ? [{ organizationId: source.id, role, evidence: pageUrl }] : []);
      if (!credits.length) continue;
      const id = `game-${hash(game.url).slice(0, 24)}`;
      const existing = games.find((g) => g.id === id);
      if (!existing) games.push({ id, title: game.name, credits });
      else {
        existing.title = game.name;
        for (const credit of credits) {
          if (!existing.credits.some((c) => c.organizationId === credit.organizationId && c.role === credit.role)) existing.credits.push(credit);
        }
      }
    }
  }
}
