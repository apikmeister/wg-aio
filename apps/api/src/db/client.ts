import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgClient, NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema/index.js";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(client: NodePgClient): Db {
  return drizzle(client, { schema, casing: "snake_case" });
}
