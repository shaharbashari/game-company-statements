import rawOrganizations from "../../data/organizations.json";
import rawStatements from "../../data/statements.json";
import rawGames from "../../data/games.json";
import rawStatus from "../../data/status.json";
import rawTopics from "../../config/topics.json";
import rawSources from "../../config/sources.json";
import { organizationSchema, statementSchema, gameSchema, statusSchema, topicSchema, sourceSchema, validateRelations } from "./schema";

export const organizations = organizationSchema.array().parse(rawOrganizations);
export const statements = statementSchema.array().parse(rawStatements);
export const games = gameSchema.array().parse(rawGames);
export const status = statusSchema.parse(rawStatus);
export const topics = topicSchema.array().parse(rawTopics);
export const sources = sourceSchema.array().parse(rawSources);
validateRelations(organizations, statements, games, topics);
export const publishedStatements = statements.filter((s) => s.status === "verified" || s.status === "unavailable");
export const listedOrganizations = organizations.filter((o) => publishedStatements.some((s) => s.organizationId === o.id));
export const base = import.meta.env.BASE_URL;
export const path = (value = "") => `${base.replace(/\/$/, "")}/${value}`;
