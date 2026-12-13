import { billingCommand } from '@mba/contracts';
import { z } from 'zod';
const row = z.object({
  scope: z.string(),
  created: z.number(),
  key: z.uuid(),
  command: billingCommand,
});
export type Pending = z.infer<typeof row>;
export async function pending(scope: string, change?: Pending | string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('nej-counter', 1);
    r.onupgradeneeded = () =>
      r.result
        .createObjectStore('pending', { keyPath: 'key' })
        .createIndex('scope', 'scope');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise<Pending[]>((resolve, reject) => {
      const tx = db.transaction('pending', change ? 'readwrite' : 'readonly');
      const store = tx.objectStore('pending');
      if (typeof change === 'string') store.delete(change);
      else if (change) store.put(change);
      const all = store.index('scope').getAll(scope);
      tx.oncomplete = () => {
        const result = z.array(row).safeParse(all.result);
        if (result.success)
          resolve(result.data.sort((a, b) => a.created - b.created));
        else reject(result.error);
      };
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
