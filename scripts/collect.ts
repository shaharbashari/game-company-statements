import { readFile, writeFile, rename } from "node:fs/promises";
import { z } from "zod";
import { sourceSchema, organizationSchema, statementSchema, gameSchema, statusSchema, topicSchema, validateRelations, type Source, type SourceStatus } from "../src/lib/schema";
import { fetchPublic } from "./collect/network";
import { parsePage, makeStatement, reconcilePage, setStatus, hash, officialGameCredits, feedArticleUrls } from "./collect/extract";
import { collectBluesky } from "./collect/bluesky";
import { collectCredits, discoverSources } from "./collect/catalog";

const read = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));
const sources = sourceSchema.array().parse(await read("config/sources.json"));
const organizations = organizationSchema.array().parse(await read("data/organizations.json"));
const statements = statementSchema.array().parse(await read("data/statements.json"));
const games = gameSchema.array().parse(await read("data/games.json"));
const status = statusSchema.parse(await read("data/status.json"));
const topics = topicSchema.array().parse(await read("config/topics.json"));
validateRelations(organizations, statements, games, topics);
const now = new Date().toISOString();
const message = (error: unknown) => error instanceof Error ? error.message.slice(0, 500) : "Unknown collection error";
const warn = (label: string, error: unknown) => console.warn(`${label}: ${message(error)}`);
status.lastAttempt = now;
let healthy = 0;
const discoveryKey = "organization-discovery";
const initialState = (): SourceStatus => ({
  lastAttempt: now, lastSuccess: null, state: "skipped", message: "Not processed",
  pendingUrls: [], visitedUrls: [],
});

function hostsFor(source: Source) {
  const hostname = new URL(source.url).hostname;
  const hosts = new Set([hostname, hostname.startsWith("www.") ? hostname.slice(4) : `www.${hostname}`]);
  for (const domain of source.officialDomains ?? []) {
    hosts.add(domain);
    hosts.add(domain.startsWith("www.") ? domain.slice(4) : `www.${domain}`);
  }
  return hosts;
}
function crawlLink(value: string, hosts: Set<string>) {
  const parsed = z.url().safeParse(value);
  if (!parsed.success) return false;
  const url = new URL(parsed.data);
  return url.protocol === "https:" && hosts.has(url.hostname) && !url.search
    && !/\.(?:png|jpe?g|gif|webp|svg|zip|pdf|mp4|mp3|css|js|xml)$/i.test(url.pathname)
    && !/\/(?:shop|cart|checkout|login|account|tag|category)(?:\/|$)/i.test(url.pathname);
}

// Discovery is bounded and cannot enroll a site without cross-checking its identity.
try {
  const discovered = await discoverSources(status.discoveryOffset);
  let enrolled = 0;
  let failed = false;
  for (const candidate of discovered.candidates) {
    if (sources.some((s) => s.wikidataId === candidate.wikidataId || new URL(s.url).hostname.replace(/^www\./, "") === new URL(candidate.url).hostname.replace(/^www\./, ""))) continue;
    try {
      sourceSchema.parse(candidate);
      const result = await fetchPublic(candidate.url, hostsFor(candidate));
      if (!result.type.includes("text/html")) continue;
      const page = parsePage(result.text, candidate.url, candidate, topics);
      if (!page.identity) continue;
      sources.push(candidate);
      enrolled++;
    } catch (error) {
      failed = true;
      warn("Discovery candidate unavailable", error);
    }
  }
  if (!failed) status.discoveryOffset = discovered.nextOffset;
  status.sources[discoveryKey] = {
    ...initialState(), state: failed ? "partial" : "ok", lastSuccess: failed ? status.sources[discoveryKey]?.lastSuccess ?? null : now,
    message: `${enrolled} organizations enrolled; ${failed ? "some candidates inaccessible; cursor retained" : "bounded discovery completed"}`,
  };
} catch (error) {
  warn("Organization discovery failed", error);
  status.sources[discoveryKey] = { ...initialState(), lastSuccess: status.sources[discoveryKey]?.lastSuccess ?? null, state: "error", message: message(error) };
}

const ordered = [...sources].sort((a, b) => (status.sources[a.id]?.lastAttempt ?? "").localeCompare(status.sources[b.id]?.lastAttempt ?? ""));
for (const source of ordered.slice(0, 6)) {
  const old = status.sources[source.id] ?? initialState();
  const state: SourceStatus = { ...old, lastAttempt: now };
  const hosts = hostsFor(source);
  try {
    const home = await fetchPublic(source.url, hosts);
    if (!home.type.includes("text/html")) throw new Error("Official source did not return HTML");
    const page = parsePage(home.text, source.url, source, topics);
    if (!page.identity) throw new Error("Website identity could not be cross-checked; automatic collection skipped");
    officialGameCredits(home.text, source.url, source, games);
    const orgIndex = organizations.findIndex((o) => o.id === source.id);
    const { officialDomains: _officialDomains, seedUrls: _seedUrls, ...organizationSource } = source;
    const organization = { ...organizationSource, verifiedAt: now };
    if (orgIndex < 0) organizations.push(organization);
    else organizations[orgIndex] = organization;
    const homeEntries = page.entries.map((entry) => makeStatement(source, entry, source.url, now, { publishedAt: page.publishedAt }));
    reconcilePage(statements, source.url, homeEntries, now);
    const visited = new Set(old.visitedUrls);
    let feedMessage = "No RSS/Atom feed advertised";
    let feedFailed = false;
    let feedLinks: string[] = [];
    const feedUrl = page.feedLinks.find((url) => hosts.has(new URL(url).hostname));
    if (feedUrl) {
      try {
        const feed = await fetchPublic(feedUrl, hosts);
        feedLinks = feedArticleUrls(feed.text, feedUrl);
        feedMessage = "RSS/Atom discovery checked";
      } catch (error) {
        feedFailed = true;
        feedMessage = `Feed unavailable: ${message(error)}`;
        warn(source.id, error);
      }
    }
    const freshLinks = [...(source.seedUrls ?? []), ...feedLinks, ...page.links].filter((url) => crawlLink(url, hosts) && !visited.has(url));
    const rechecks = statements.filter((s) => s.organizationId === source.id && s.sourceType === "website" && s.sourceUrl !== source.url)
      .sort((a, b) => a.lastCheckedAt.localeCompare(b.lastCheckedAt)).slice(0, 2).map((s) => s.sourceUrl);
    const prioritized = [freshLinks[0], rechecks[0], old.pendingUrls[0]].filter((url): url is string => Boolean(url));
    const queue = [...new Set([...prioritized, ...rechecks, ...old.pendingUrls, ...freshLinks])].filter((url) => url !== source.url);
    const failures: string[] = [];
    for (const url of queue.splice(0, 3)) {
      try {
        const result = await fetchPublic(url, hosts);
        if (!result.type.includes("text/html")) throw new Error("Unsupported page content type");
        const document = parsePage(result.text, url, source, topics);
        officialGameCredits(result.text, url, source, games);
        const entries = document.entries.map((entry) => makeStatement(source, entry, url, now, { publishedAt: document.publishedAt }));
        reconcilePage(statements, url, entries, now);
        visited.add(url);
        for (const link of document.links.filter((l) => crawlLink(l, hosts) && !visited.has(l))) {
          if (queue.length < 200 && !queue.includes(link)) queue.push(link);
        }
      } catch (error) {
        warn(`Page check failed for ${source.id}`, error);
        failures.push(url);
        for (const statement of statements.filter((s) => s.sourceUrl === url && s.status === "verified")) setStatus(statement, "unavailable", now);
      }
    }
    let social = "No official Bluesky profile linked from the homepage";
    let socialFailed = false;
    if (page.bluesky) {
      try { social = await collectBluesky(source, page.bluesky, state, statements, topics, now); }
      catch (error) { socialFailed = true; social = `Bluesky unavailable: ${message(error)}`; warn(source.id, error); }
    }
    let catalog: string;
    let catalogFailed = false;
    try { catalog = await collectCredits(source, games); }
    catch (error) { catalogFailed = true; catalog = `Game catalog unavailable: ${message(error)}`; warn(source.id, error); }
    state.pendingUrls = [...new Set([...queue, ...failures])].slice(0, 200);
    state.visitedUrls = [...visited].slice(-2000);
    state.state = failures.length || socialFailed || catalogFailed || feedFailed || state.pendingUrls.length ? "partial" : "ok";
    state.lastSuccess = now;
    state.message = `Website checked; ${state.pendingUrls.length} pages pending. ${feedMessage}. ${social}. ${catalog}.`.slice(0, 1000);
    healthy++;
  } catch (error) {
    warn(`Source ${source.id} failed`, error);
    state.state = "error";
    state.message = message(error);
  }
  status.sources[source.id] = state;
}
if (healthy > 0) status.lastSuccessfulCollection = now;
status.dataRevision = hash(JSON.stringify({ organizations, statements, games })).slice(0, 16);
organizationSchema.array().parse(organizations);
statementSchema.array().parse(statements);
gameSchema.array().parse(games);
sourceSchema.array().parse(sources);
statusSchema.parse(status);
validateRelations(organizations, statements, games, topics);
const output: Record<string, unknown> = {
  "config/sources.json": sources, "data/organizations.json": organizations,
  "data/statements.json": statements, "data/games.json": games, "data/status.json": status,
};
for (const [file, value] of Object.entries(output)) await writeFile(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
for (const file of Object.keys(output)) await rename(`${file}.tmp`, file);
console.log(`Collection complete: ${healthy}/${Math.min(ordered.length, 6)} websites checked; ${statements.length} statement records. Coverage failures are recorded in data/status.json.`);
if (healthy === 0) process.exitCode = 2;
