// Use the existing stores. Changing the IndexedDB version could block
// existing tabs. Read one extra key to determine whether another page exists.
export const pageSize = 10;
export async function keyPage(
  open: () => Promise<IDBDatabase>,
  store: string,
  prefix: string,
  after: string,
) {
  const db = await open();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const range = IDBKeyRange.bound(prefix + after, prefix + "\uffff", true, true);
      const req = db
        .transaction(store)
        .objectStore(store)
        .getAllKeys(range, pageSize + 1);
      req.onsuccess = () =>
        resolve(
          req.result
            .filter((key): key is string => typeof key === "string" && key.startsWith(prefix))
            .map((key) => key.slice(prefix.length)),
        );
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}
