import { z } from "zod";
import type { Source, SourceStatus, Statement, Topic } from "../../src/lib/schema";
import { fetchPublic } from "./network";
import { makeStatement, mergeStatement, qualify, setStatus } from "./extract";

const API = "https://public.api.bsky.app/xrpc/";
const hosts = new Set(["public.api.bsky.app"]);
const postSchema = z.object({
  uri: z.string(),
  cid: z.string(),
  author: z.object({ did: z.string() }),
  record: z.object({
    text: z.string(),
    createdAt: z.iso.datetime(),
    langs: z.array(z.string()).optional(),
    reply: z.unknown().optional(),
    embed: z.unknown().optional(),
  }),
});
const feedSchema = z.object({
  feed: z.array(z.object({ post: postSchema, reason: z.unknown().optional() })),
  cursor: z.string().optional(),
});

async function api(method: string, params: Record<string, string>) {
  const { text } = await fetchPublic(`${API}${method}?${new URLSearchParams(params)}`, hosts, "api");
  return JSON.parse(text) as unknown;
}

export async function collectBluesky(source: Source, profileUrl: string, state: SourceStatus, statements: Statement[], topics: Topic[], now: string) {
  const handle = new URL(profileUrl).pathname.split("/")[2];
  const profile = z.object({ did: z.string(), handle: z.string(), displayName: z.string() }).parse(await api("app.bsky.actor.getProfile", { actor: handle }));
  if (profile.displayName.trim().toLowerCase() !== source.name.trim().toLowerCase()) {
    throw new Error("Linked Bluesky profile does not identify itself as the company; skipped");
  }
  if (state.blueskyDid && state.blueskyDid !== profile.did) throw new Error("Official account identity changed; collection stopped");
  state.blueskyDid = profile.did;
  const params = { actor: profile.did, limit: "50", filter: "posts_no_replies" };
  const head = feedSchema.parse(await api("app.bsky.feed.getAuthorFeed", params));
  const backlog = state.blueskyCursor
    ? feedSchema.parse(await api("app.bsky.feed.getAuthorFeed", { ...params, cursor: state.blueskyCursor }))
    : head;
  const nextCursor = backlog.cursor;

  for (const item of [...head.feed, ...backlog.feed]) {
    if (item.reason || item.post.author.did !== profile.did || item.post.record.reply || item.post.record.embed) continue;
    const record = item.post.record;
    const entry = qualify(record.text, topics, record.langs?.join(",") === "en" ? "en" : "", true);
    if (!entry) continue;
    const rkey = item.post.uri.split("/").at(-1)!;
    const url = `https://bsky.app/profile/${profile.did}/post/${rkey}`;
    mergeStatement(statements, makeStatement(source, entry, url, now, {
      sourceId: item.post.uri,
      sourceType: "bluesky",
      publishedAt: record.createdAt,
    }));
  }

  const previous = statements.filter((s) => s.organizationId === source.id && s.sourceType === "bluesky")
    .sort((a, b) => a.lastCheckedAt.localeCompare(b.lastCheckedAt)).slice(0, 10);
  if (previous.length) {
    const params = new URLSearchParams();
    for (const statement of previous) params.append("uris", statement.sourceId);
    const { text } = await fetchPublic(`${API}app.bsky.feed.getPosts?${params}`, hosts, "api");
    const response = z.object({ posts: z.array(postSchema) }).parse(JSON.parse(text));
    for (const statement of previous) {
      const post = response.posts.find((p) => p.uri === statement.sourceId);
      if (!post) { setStatus(statement, "unavailable", now); continue; }
      const entry = !post.record.reply && !post.record.embed && post.author.did === profile.did
        ? qualify(post.record.text, topics, post.record.langs?.join(",") === "en" ? "en" : "", true)
        : null;
      if (!entry || entry.quote !== statement.quote) setStatus(statement, "edited", now);
      else mergeStatement(statements, makeStatement(source, entry, statement.sourceUrl, now, {
        sourceId: post.uri, sourceType: "bluesky", publishedAt: post.record.createdAt,
      }));
    }
  }
  state.blueskyCursor = nextCursor;
  state.blueskyLastSuccess = now;
  return `Official Bluesky account checked; ${nextCursor ? "historical backlog remains" : "feed pagination complete"}`;
}
