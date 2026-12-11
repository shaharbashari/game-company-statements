import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { organizationSchema, statementSchema, gameSchema, statusSchema, sourceSchema, topicSchema, validateRelations } from "../src/lib/schema";

const json = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));
const organizations = organizationSchema.array().parse(await json("data/organizations.json"));
const statements = statementSchema.array().parse(await json("data/statements.json"));
const games = gameSchema.array().parse(await json("data/games.json"));
statusSchema.parse(await json("data/status.json"));
sourceSchema.array().parse(await json("config/sources.json"));
const topics = topicSchema.array().parse(await json("config/topics.json"));
validateRelations(organizations, statements, games, topics);
for (const statement of statements) {
  const contentHash = createHash("sha256").update(statement.context).digest("hex");
  if (contentHash !== statement.contentHash) throw new Error(`Statement content hash mismatch: ${statement.id}`);
  const expectedId = `s-${createHash("sha256").update(`${statement.organizationId}\n${statement.sourceId}\n${statement.quote}`).digest("hex").slice(0, 24)}`;
  if (expectedId !== statement.id) throw new Error(`Statement ID does not match its source and excerpt: ${statement.id}`);
}
console.log(`Validated ${organizations.length} organizations, ${statements.length} statements, ${games.length} games.`);
