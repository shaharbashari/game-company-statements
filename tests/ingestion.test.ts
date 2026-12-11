import { describe, expect, it } from "vitest";
import rawTopics from "../config/topics.json";
import { qualify, parsePage, makeStatement, mergeStatement, reconcilePage, setStatus, officialGameCredits, feedArticleUrls } from "../scripts/collect/extract";
import { assertPublicAddress, validateTarget } from "../scripts/collect/network";
import { topicSchema, statementSchema, validateRelations, type Source, type Statement, type Game } from "../src/lib/schema";

const topics = topicSchema.array().parse(rawTopics);
const source: Source = {
  id: "fixture-studio", name: "Fixture Studio", url: "https://studio.example/",
  provenance: "https://studio.example/", identityStatus: "seed", note: "Fictional test source",
};
const now = "2026-01-01T00:00:00.000Z";
const later = "2026-01-08T00:00:00.000Z";
const text = "We stand in solidarity with the Palestinian people.";
const html = (paragraph: string, extra = "") => `<html lang="en"><head><title>Fixture Studio</title></head><body><main><h1>Fixture Studio statement</h1>${extra}<p>${paragraph}</p></main></body></html>`;

describe("conservative organizational attribution", () => {
  it("extracts a short exact organizational statement with context", () => {
    const page = parsePage(html(text), source.url, source, topics);
    expect(page.identity).toBe(true);
    expect(page.entries).toEqual([{ quote: text, context: text, topicIds: ["palestinian-solidarity"] }]);
    const statement = makeStatement(source, page.entries[0], source.url, now);
    expect(statementSchema.parse(statement).publishedAt).toBeNull();
  });
  it.each([
    `A journalist said: "${text}"`,
    `We do not support Palestine.`,
    `Personally, ${text}`,
    `If we support Palestine, that is hypothetical.`,
    `For example, ${text}`,
    `This is satire. ${text}`,
    `We support Palestine, but this was retracted.`,
  ])("rejects personal, negated, reported, or ambiguous text: %s", (value) => {
    expect(qualify(value, topics, "en", true)).toBeNull();
  });
  it("does not accept a personal account or unsupported language", () => {
    expect(qualify(text, topics, "en", false)).toBeNull();
    expect(qualify(text, topics, "", true)).toBeNull();
    expect(qualify(text, topics, "fr", true)).toBeNull();
  });
  it("rejects surrounding negation instead of selecting a misleading sentence", () => {
    expect(parsePage(html(text, "<p>This example is not our position.</p>"), source.url, source, topics).entries).toEqual([]);
  });
  it("does not extract block quotes or unrelated page fragments", () => {
    expect(parsePage(html("Welcome.", `<blockquote><p>${text}</p></blockquote>`), source.url, source, topics).entries).toEqual([]);
    expect(parsePage(html(text).replace("<title>Fixture Studio</title>", "<title>Someone else's page</title>"), source.url, source, topics).entries).toEqual([]);
  });
  it("cross-checks an approved company domain and rejects unapproved lookalikes", () => {
    const houseHouse: Source = {
      id: "house-house", name: "House House", url: "https://www.househouse.com/",
      provenance: "https://www.househouse.com/", identityStatus: "cross-checked",
      officialDomains: ["bigwalk.game"], note: "Official game domain",
    };
    const html = '<html lang="en"><title>Regarding Xbox</title><body><main><p>House House has decided not to release its game on Xbox.</p></main></body></html>';
    expect(parsePage(html, "https://bigwalk.game/xbox/", houseHouse, topics).identity).toBe(true);
    expect(parsePage(html, "https://lookalike.example/xbox/", houseHouse, topics).identity).toBe(false);
    expect(parsePage("<html><title>House</title><body>Studio homepage.</body></html>", houseHouse.url, houseHouse, topics).identity).toBe(true);
  });
  it("keeps humanitarian assistance separate from solidarity and requires regional context", () => {
    expect(qualify("We are donating to medical aid in Gaza.", topics, "en", true)?.topicIds).toEqual(["humanitarian-assistance"]);
    expect(qualify("We call for a ceasefire.", topics, "en", true)).toBeNull();
  });
  it("accepts a direct organizational slogan but not someone reporting it", () => {
    expect(qualify("Free Palestine.", topics, "en", true)?.topicIds).toEqual(["palestinian-solidarity"]);
    expect(qualify('They said "Free Palestine."', topics, "en", true)).toBeNull();
    expect(qualify("Free Palestine.", topics, "en", false)).toBeNull();
  });
  it("keeps BDS support and creator-support topics separate from generic solidarity labels", () => {
    expect(new RegExp(topics.find((t) => t.id === "bds-boycott")!.pattern, "i").test(
      "We follow the Palestinian-led BDS movement's call to boycott Microsoft."
    )).toBe(true);
    expect(new RegExp(topics.find((t) => t.id === "supporting-palestinian-creators")!.pattern, "i").test(
      "We want to push against the dehumanisation of Palestinians."
    )).toBe(true);
    expect(new RegExp(topics.find((t) => t.id === "supporting-palestinian-creators")!.pattern, "i").test(
      "We stand with the Palestinian people."
    )).toBe(false);
  });
  it("enforces excerpt and context length bounds", () => {
    expect(qualify(`${text} ${"Additional context. ".repeat(100)}`, topics, "en", true)).toBeNull();
  });
});

describe("durable record updates", () => {
  const fixture = () => makeStatement(source, qualify(text, topics, "en", true)!, source.url, now);
  it("deduplicates replayed entries and preserves first verification", () => {
    const statements: Statement[] = [];
    mergeStatement(statements, fixture());
    mergeStatement(statements, { ...fixture(), firstVerifiedAt: later, lastVerifiedAt: later, lastCheckedAt: later });
    expect(statements).toHaveLength(1);
    expect(statements[0].firstVerifiedAt).toBe(now);
    expect(statements[0].lastVerifiedAt).toBe(later);
  });
  it("suppresses changed context and restores a subsequently verified source", () => {
    const statements = [fixture()];
    reconcilePage(statements, source.url, [], later);
    expect(statements[0].status).toBe("edited");
    const restored = { ...fixture(), lastCheckedAt: later, lastVerifiedAt: later };
    reconcilePage(statements, source.url, [restored], later);
    expect(statements[0].status).toBe("verified");
    expect(statements[0].history.map((h) => h.status)).toEqual(["verified", "edited", "verified"]);
  });
  it("does not automatically invalidate curated records the extractor cannot reproduce", () => {
    const statement = { ...fixture(), recordOrigin: "curated" as const };
    const statements = [statement];
    reconcilePage(statements, source.url, [], later);
    expect(statements[0].status).toBe("verified");
    expect(statements[0].lastCheckedAt).toBe(now);
  });
  it("does not erase a record or claim retraction when a source becomes unavailable", () => {
    const statement = fixture();
    setStatus(statement, "unavailable", later);
    expect(statement.quote).toBe(text);
    expect(statement.lastVerifiedAt).toBe(now);
    expect(statement.status).toBe("unavailable");
  });
  it("rejects fabricated quotations and unknown organization relationships", () => {
    expect(statementSchema.safeParse({ ...fixture(), quote: "A fabricated quote." }).success).toBe(false);
    expect(() => validateRelations([], [fixture()], [], topics)).toThrow("unknown organization");
  });
});

describe("game credits", () => {
  it("preserves publisher versus developer roles and stable game URL identity", () => {
    const games: Game[] = [];
    const catalog = `<script type="application/ld+json">${JSON.stringify({
      "@type": "VideoGame", name: "Fictional Game", url: "https://studio.example/games/fictional/",
      publisher: { "@type": "Organization", name: source.name },
      developer: { "@type": "Organization", name: "Another Studio" },
    })}</script>`;
    officialGameCredits(catalog, source.url, source, games);
    officialGameCredits(catalog, source.url, source, games);
    expect(games).toHaveLength(1);
    expect(games[0].credits).toEqual([{ organizationId: source.id, role: "publisher", evidence: source.url }]);
  });
  it("rejects event records without event context and distinguishes project support from development", () => {
    const statement = makeStatement(source, qualify(text, topics, "en", true)!, source.url, now);
    expect(statementSchema.safeParse({ ...statement, sourceType: "event" }).success).toBe(false);
    const network = { ...source, id: "network", kind: "industry-network" as const };
    const games: Game[] = [{
      id: "game-000000000000000000000001",
      title: "Supported Project",
      credits: [{ organizationId: "network", role: "supporter", evidence: source.url }],
    }];
    expect(() => validateRelations([{ ...network, verifiedAt: now }], [], games, topics)).not.toThrow();
  });

  describe("feed discovery", () => {
    it("extracts RSS and Atom article links, not feed self-links", () => {
      expect(feedArticleUrls("<rss><channel><item><link>https://studio.example/news/1</link></item></channel></rss>", source.url))
        .toEqual(["https://studio.example/news/1"]);
      expect(feedArticleUrls('<feed><entry><link rel="self" href="/feed/1"/><link rel="alternate" href="/news/1"/></entry></feed>', source.url))
        .toEqual(["https://studio.example/news/1"]);
      expect(() => feedArticleUrls("<html>Not a feed</html>", source.url)).toThrow("Unsupported feed");
    });
  });
});

describe("safe source fetching", () => {
  it.each(["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "::1", "::ffff:127.0.0.1", "fc00::1"])("rejects non-public address %s", (address) => {
    expect(() => assertPublicAddress(address)).toThrow();
  });
  it("accepts public addresses and rejects unapproved URL destinations", () => {
    expect(() => assertPublicAddress("8.8.8.8")).not.toThrow();
    const hosts = new Set(["studio.example"]);
    expect(validateTarget(source.url, hosts).hostname).toBe("studio.example");
    for (const url of ["https://evil.example/", "http://studio.example/", "https://user:pass@studio.example/", "https://studio.example:8443/", "https://127.0.0.1/"]) {
      expect(() => validateTarget(url, hosts)).toThrow();
    }
  });
});
