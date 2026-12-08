/* Nostalgiq — browser storage (IndexedDB).
 * Stores: "memories" (JSON records), "audio" (Blob recordings) and "photos" (Blob images).
 * Nothing here talks to a network.
 */
(function (root) {
  'use strict';

  const NAME = 'nostalgiq';
  const VERSION = 2;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in root)) {
        reject(new Error('This browser does not support IndexedDB, so Nostalgiq cannot save anything.'));
        return;
      }
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('memories')) db.createObjectStore('memories', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('audio')) {
          const s = db.createObjectStore('audio', { keyPath: 'id' });
          s.createIndex('memoryId', 'memoryId', { unique: false });
        }
        if (!db.objectStoreNames.contains('photos')) {
          const s = db.createObjectStore('photos', { keyPath: 'id' });
          s.createIndex('memoryId', 'memoryId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Storage is blocked by another open Nostalgiq tab. Close other tabs and reload.'));
    });
    return dbPromise;
  }

  async function run(storeName, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      const req = fn(store);
      if (req && typeof req === 'object' && 'onsuccess' in req) {
        req.onsuccess = () => { result = req.result; };
      }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted'));
    });
  }

  const DB = {
    open,
    getAll: (store) => run(store, 'readonly', (s) => s.getAll()),
    get: (store, id) => run(store, 'readonly', (s) => s.get(id)),
    put: (store, value) => run(store, 'readwrite', (s) => s.put(value)),
    del: (store, id) => run(store, 'readwrite', (s) => s.delete(id)),
    forMemory: (store, memoryId) => run(store, 'readonly', (s) => s.index('memoryId').getAll(memoryId)),
    audioForMemory: (memoryId) => DB.forMemory('audio', memoryId),
    async deleteForMemory(store, memoryId) {
      const items = await DB.forMemory(store, memoryId);
      for (const c of items) await DB.del(store, c.id);
    },
    deleteAudioForMemory: (memoryId) => DB.deleteForMemory('audio', memoryId),
  };

  root.DB = DB;
})(typeof window !== 'undefined' ? window : globalThis);
