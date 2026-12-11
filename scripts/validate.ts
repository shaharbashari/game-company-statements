import { readFile } from "node:fs/promises";
import { organizationSchema, statementSchema, gameSchema, statusSchema, sourceSchema, topicSchema, validateRelations } from "../src/lib/schema";

const json = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));
const organizations = organizationSchema.array().parse(await json("data/organizations.json"));
const statements = statementSchema.array().parse(await json("data/statements.json"));
const games = gameSchema.array().parse(await json("data/games.json"));
statusSchema.parse(await json("data/status.json"));
sourceSchema.array().parse(await json("config/sources.json"));
const topics = topicSchema.array().parse(await json("config/topics.json"));
validateRelations(organizations, statements, games, topics);
console.log(`Validated ${organizations.length} organizations, ${statements.length} statements, ${games.length} games.`);
