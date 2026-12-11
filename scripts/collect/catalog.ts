import { z } from "zod";
import { fetchPublic } from "./network";
import type { Game, Source } from "../../src/lib/schema";

const hosts = new Set(["query.wikidata.org"]);
const bindingsSchema = z.object({
  results: z.object({ bindings: z.array(z.record(z.string(), z.object({ value: z.string() }))) }),
});
const entityId = (url: string) => {
  const match = /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/.exec(url);
  if (!match) throw new Error("Invalid Wikidata entity");
  return match[1];
};
async function query(sparql: string) {
  const url = `https://query.wikidata.org/sparql?${new URLSearchParams({ query: sparql, format: "json" })}`;
  const result = await fetchPublic(url, hosts, "api");
  return bindingsSchema.parse(JSON.parse(result.text)).results.bindings;
}

export async function discoverSources(offset: number): Promise<{ candidates: Source[]; nextOffset: number }> {
  const rows = await query(`
    SELECT DISTINCT ?org ?orgLabel ?site WHERE {
      ?org wdt:P31/wdt:P279* wd:Q4830453; wdt:P856 ?site.
      ?game wdt:P178 ?org.
      FILTER(STRSTARTS(STR(?site), "https://"))
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } ORDER BY ?org ?site LIMIT 5 OFFSET ${offset}
  `);
  return {
    candidates: rows.map((row) => {
      if (!row.org || !row.orgLabel || !row.site) throw new Error("Incomplete organization discovery record");
      const qid = entityId(row.org.value);
      return {
        id: `company-${qid.toLowerCase()}`,
        name: row.orgLabel.value,
        url: row.site.value,
        provenance: `https://www.wikidata.org/wiki/${qid}`,
        identityStatus: "cross-checked",
        note: "Official-website claim from Wikidata cross-checked against the website's self-identification. No political position is implied.",
        wikidataId: qid,
      };
    }),
    nextOffset: rows.length < 5 ? 0 : offset + 5,
  };
}

export async function collectCredits(source: Source, games: Game[]) {
  let qid = source.wikidataId;
  if (!qid) {
    const site = new URL(source.url);
    const alternate = new URL(source.url);
    alternate.hostname = site.hostname.startsWith("www.") ? site.hostname.slice(4) : `www.${site.hostname}`;
    const variants = [site.href, alternate.href, site.href.replace("https:", "http:"), alternate.href.replace("https:", "http:")];
    const rows = await query(`SELECT DISTINCT ?org WHERE {
      VALUES ?site { ${variants.map((v) => `<${v}>`).join(" ")} }
      ?org wdt:P856 ?site. ?game wdt:P178 ?org.
    } LIMIT 2`);
    if (rows.length !== 1 || !rows[0].org) return "No unique catalog organization match; game coverage incomplete";
    qid = entityId(rows[0].org.value);
    source.wikidataId = qid;
  }
  const rows = await query(`SELECT DISTINCT ?game ?gameLabel ?role WHERE {
    VALUES ?role { wdt:P178 wdt:P123 }
    ?game ?role wd:${qid}.
    ?game wdt:P31/wdt:P279* wd:Q7889.
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
  } LIMIT 200`);
  for (const row of rows) {
    if (!row.game || !row.gameLabel || !row.role) throw new Error("Incomplete game credit record");
    const id = entityId(row.game.value);
    const role = row.role.value.endsWith("/P178") ? "developer" : row.role.value.endsWith("/P123") ? "publisher" : null;
    if (!role) throw new Error("Unsupported credit role");
    if (row.gameLabel.value === id) continue;
    const credit = { organizationId: source.id, role, evidence: `https://www.wikidata.org/wiki/${id}` } as const;
    const game = games.find((g) => g.id === id);
    if (!game) games.push({ id, title: row.gameLabel.value, credits: [credit] });
    else if (!game.credits.some((c) => c.organizationId === source.id && c.role === role)) game.credits.push(credit);
  }
  return `${rows.length} catalog credit rows checked; catalog is not guaranteed complete${rows.length === 200 ? "; result cap reached" : ""}`;
}
