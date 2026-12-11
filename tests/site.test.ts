import { afterAll, expect, it } from "vitest";
import { mkdtemp, cp, symlink, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { makeStatement, parsePage } from "../scripts/collect/extract";
import { topicSchema, type Source } from "../src/lib/schema";
import rawTopics from "../config/topics.json";

const temp = await mkdtemp(join(tmpdir(), "game-archive-fixture-"));
afterAll(async () => { await rm(temp, { recursive: true, force: true }); });

it("builds a collected fixture with searchable evidence and blocks invalid publication", async () => {
  for (const file of ["src", "scripts", "config", "data", "package.json", "astro.config.mjs", "tsconfig.json"]) {
    await cp(join(process.cwd(), file), join(temp, file), { recursive: true });
  }
  await symlink(join(process.cwd(), "node_modules"), join(temp, "node_modules"), "dir");
  const source: Source = {
    id: "fixture-studio", name: "Fixture <Studio>", url: "https://studio.example/",
    provenance: "https://studio.example/", identityStatus: "seed", note: "Fictional test source",
  };
  const now = "2026-01-01T00:00:00.000Z";
  const html = '<html lang="en"><title>Fixture &lt;Studio&gt;</title><main><h1>Fixture &lt;Studio&gt;</h1><p>We stand with Palestine.</p></main></html>';
  const extracted = parsePage(html, source.url, source, topicSchema.array().parse(rawTopics));
  expect(extracted.entries).toHaveLength(1);
  const statement = makeStatement(source, extracted.entries[0], source.url, now);
  await writeFile(join(temp, "data/organizations.json"), JSON.stringify([{ ...source, verifiedAt: now }]));
  await writeFile(join(temp, "data/statements.json"), JSON.stringify([statement]));
  await writeFile(join(temp, "data/games.json"), JSON.stringify([{
    id: "game-000000000000000000000000",
    title: "Fictional Game",
    credits: [{ organizationId: source.id, role: "developer", evidence: source.url }],
  }]));
  const build = () => execFileSync("npm", ["run", "build"], { cwd: temp, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" }, stdio: "pipe" });
  build();
  const index = await readFile(join(temp, "dist/index.html"), "utf8");
  expect(index).toContain("We stand with Palestine.");
  expect(index).toContain("Fixture &lt;Studio&gt;");
  expect(index).not.toContain("Fixture <Studio>");
  expect(index).toMatch(/data-search="[^"]*fictional game/);
  expect(await readFile(join(temp, "dist/games/game-000000000000000000000000/index.html"), "utf8"))
    .toContain("Fictional Game");
  const detail = await readFile(join(temp, `dist/statements/${statement.id}/index.html`), "utf8");
  expect(detail).toContain("Surrounding source text");
  expect(detail).toContain("https://studio.example/");
  await writeFile(join(temp, "data/statements.json"), JSON.stringify([{ ...statement, quote: "Fabricated quote." }]));
  expect(build).toThrow();
  expect(await readFile(join(temp, "dist/index.html"), "utf8")).toBe(index);
}, 30_000);
