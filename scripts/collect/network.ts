import { lookup } from "node:dns/promises";
import { get } from "node:https";
import ipaddr from "ipaddr.js";
import robotsParser from "robots-parser";
import { safeUrl } from "../../src/lib/schema";

export const USER_AGENT = "GameCompanyStatements/1.0 (+https://github.com/shaharbashari/game-company-statements)";
const MAX_BYTES = 2_000_000;
let requests = 0;
const MAX_REQUESTS = 100;
const robotCache = new Map<string, ReturnType<typeof robotsParser>>();
const lastRequest = new Map<string, number>();

export function assertPublicAddress(address: string) {
  if (!ipaddr.isValid(address) || ipaddr.process(address).range() !== "unicast") {
    throw new Error("Blocked non-public network address");
  }
}

export function validateTarget(value: string, hosts: Set<string>) {
  const url = new URL(safeUrl.parse(value));
  if (!hosts.has(url.hostname) || ipaddr.isValid(url.hostname.replace(/^\[|\]$/g, ""))) {
    throw new Error("Blocked unapproved host");
  }
  return url;
}

export class FetchError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

async function request(value: string, hosts: Set<string>, redirects = 0): Promise<{ text: string; type: string }> {
  const url = validateTarget(value, hosts);
  if (++requests > MAX_REQUESTS) throw new FetchError("Per-run request budget exhausted");
  if (redirects > 3) throw new FetchError("Redirect limit exceeded");
  const wait = Math.max(0, 1000 - (Date.now() - (lastRequest.get(url.hostname) ?? 0)));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequest.set(url.hostname, Date.now());
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length) throw new FetchError("DNS returned no addresses");
  for (const { address } of addresses) assertPublicAddress(address);
  const address = addresses[0];
  return new Promise((resolve, reject) => {
    const req = get(url, {
      agent: false,
      family: address.family,
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/json,application/xml,text/plain", "Accept-Encoding": "identity" },
    }, (res) => {
      const code = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
        res.resume();
        resolve(request(new URL(res.headers.location, url).href, hosts, redirects + 1));
        return;
      }
      if (code !== 200) {
        res.resume();
        reject(new FetchError(`HTTP ${code}`, code));
        return;
      }
      if (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity") {
        res.destroy();
        reject(new FetchError("Unsupported content encoding"));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          res.destroy(new FetchError("Response exceeds size limit"));
        } else chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => resolve({ text: Buffer.concat(chunks).toString("utf8"), type: String(res.headers["content-type"] ?? "") }));
    });
    const timer = setTimeout(() => req.destroy(new FetchError("Request deadline exceeded")), 20_000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
  });
}

export async function fetchPublic(value: string, hosts: Set<string>, kind: "page" | "api" = "page") {
  const url = validateTarget(value, hosts);
  if (kind === "page") {
    if (!robotCache.has(url.origin)) {
      const robotsUrl = `${url.origin}/robots.txt`;
      try {
        const result = await request(robotsUrl, hosts);
        robotCache.set(url.origin, robotsParser(robotsUrl, result.text));
      } catch (error) {
        if (error instanceof FetchError && error.status === 404) robotCache.set(url.origin, robotsParser(robotsUrl, ""));
        else throw error;
      }
    }
    const rules = robotCache.get(url.origin)!;
    if (rules.isAllowed(url.href, USER_AGENT) === false) throw new FetchError("robots.txt disallows collection");
    const delay = rules.getCrawlDelay(USER_AGENT) ?? 0;
    if (delay > 10) throw new FetchError("Required crawl delay exceeds collector budget");
    if (delay > 1) await new Promise((resolve) => setTimeout(resolve, delay * 1000));
  }
  return request(url.href, hosts);
}
