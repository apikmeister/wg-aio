import { startStack } from "./support/stack.js";

// the tests read the sites' addresses from here
export default async function globalSetup() {
  const { origins, stop } = await startStack();
  Object.assign(process.env, origins);
  return stop;
}
