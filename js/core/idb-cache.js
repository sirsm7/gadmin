const DB_NAME = "gadmin_ou_cache_db";
const DB_VERSION = 2;
const STORE_NAME = "kv_store";
const DEFAULT_TTL_MS = 1000 * 60 * 30;

if (!window.__memoryCache) {
  window.__memoryCache = new Map();
}

let dbInstancePromise = null;

function openCacheDB() {
  if (dbInstancePromise) {
    return dbInstancePromise;
  }

  dbInstancePromise = new Promise((resolve) => {
    if (!("indexedDB" in window)) {
      resolve(null);
      return;
    }

    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };

      request.onsuccess = (event) => {
        resolve(event.target.result);
      };

      request.onerror = () => {
        resolve(null);
      };

      request.onblocked = () => {
        resolve(null);
      };
    } catch (_) {
      resolve(null);
    }
  });

  return dbInstancePromise;
}

export async function getCachedItem(key, ttlMs = DEFAULT_TTL_MS) {
  const now = Date.now();
  const db = await openCacheDB();

  if (db) {
    try {
      const record = await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });

      if (record) {
        const isFresh = now - record.updatedAt <= ttlMs;
        window.__memoryCache.set(key, record);
        return {
          data: record.data,
          isFresh,
          updatedAt: record.updatedAt
        };
      }
    } catch (_) {
      resolveMemoryFallback();
    }
  }

  function resolveMemoryFallback() {
    return null;
  }

  const memRecord = window.__memoryCache.get(key);
  if (memRecord) {
    const isFresh = now - memRecord.updatedAt <= ttlMs;
    return {
      data: memRecord.data,
      isFresh,
      updatedAt: memRecord.updatedAt
    };
  }

  return null;
}

export async function setCachedItem(key, data) {
  const record = {
    key,
    data,
    updatedAt: Date.now()
  };

  window.__memoryCache.set(key, record);

  const db = await openCacheDB();
  if (db) {
    try {
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(record);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      });
    } catch (_) {
      return false;
    }
  }

  return true;
}

export async function clearCachedItem(key) {
  window.__memoryCache.delete(key);

  const db = await openCacheDB();
  if (db) {
    try {
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(key);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
      });
    } catch (_) {
      return false;
    }
  }

  return true;
}