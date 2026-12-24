import { startStack } from "./support/stack.js";

// the tests read the sites' addresses and the database's from here
export default async function globalSetup() {
  const { env, stop } = await startStack();
  Object.assign(process.env, env);
  return stop;
}
