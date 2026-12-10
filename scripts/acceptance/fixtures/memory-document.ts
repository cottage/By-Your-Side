import { InProcessLock, type DocumentPersistence } from "../../../agent/src/document-persistence.js";

export function memoryDocument(): DocumentPersistence {
  let text: string | null = null;
  const lock = new InProcessLock();

  return { read: async () => text, exclusive: fn => lock.run(fn), write: async next => { text = next; } };
}
