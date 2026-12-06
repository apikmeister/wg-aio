import type { Storage } from "../src/uploads/storage.js";

// a bucket in memory, for tests that only list and delete
export function memoryStorage() {
  const objects = new Map<string, Date>();
  const missing = async (): Promise<never> => {
    throw new Error("not in the memory bucket");
  };
  const storage: Storage = {
    presignPost: missing,
    presignGet: missing,
    head: missing,
    read: missing,
    write: missing,
    remove: async (key) => {
      objects.delete(key);
    },
    keysOlderThan: async (prefix, before) =>
      [...objects].filter(([key, at]) => key.startsWith(prefix) && at < before).map(([key]) => key),
  };
  return { storage, objects };
}
