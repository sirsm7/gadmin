const DB_NAME = "gadmin_ou_cache_db";
const DB_VERSION = 3;
const STORE_NAME = "kv_store";
const DEFAULT_TTL_MS = 1000 * 60 * 30;
const DB_OPEN_TIMEOUT_MS = 3000;

const memoryCache = new Map();
let dbInstancePromise = null;

function isValidKey(key) {
  return typeof key === "string" && key.trim() !== "";
}

function normalizeTtl(ttlMs) {
  if (typeof ttlMs === "number" && Number.isFinite(ttlMs) && ttlMs >= 0) {
    return ttlMs;
  }
  return DEFAULT_TTL_MS;
}

function buildCacheResult(record, ttlMs, now) {
  return {
    data: record.data,
    isFresh: now - record.updatedAt <= ttlMs,
    updatedAt: record.updatedAt
  };
}

function openCacheDB() {
  if (dbInstancePromise) {
    return dbInstancePromise;
  }

  if (typeof window === "undefined" || !("indexedDB" in window) || !window.indexedDB) {
    return Promise.resolve(null);
  }

  let openPromise = null;

  openPromise = new Promise((resolve) => {
    let settled = false;
    let timeoutId = null;

    const resetIfCurrent = () => {
      if (dbInstancePromise === openPromise) {
        dbInstancePromise = null;
      }
    };

    const finish = (db) => {
      if (settled) {
        if (db && typeof db.close === "function") {
          db.close();
        }
        return;
      }
      settled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (!db) {
        resetIfCurrent();
      }
      resolve(db || null);
    };

    timeoutId = window.setTimeout(() => {
      finish(null);
    }, DB_OPEN_TIMEOUT_MS);

    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (db.objectStoreNames.contains(STORE_NAME)) {
          db.deleteObjectStore(STORE_NAME);
        }
        db.createObjectStore(STORE_NAME, { keyPath: "key" });
      };

      request.onsuccess = (event) => {
        const db = event.target.result;
        if (settled) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          resetIfCurrent();
        };
        db.onclose = () => {
          resetIfCurrent();
        };
        finish(db);
      };

      request.onerror = () => {
        finish(null);
      };

      request.onblocked = () => {
        finish(null);
      };
    } catch {
      finish(null);
    }
  });

  dbInstancePromise = openPromise;
  return openPromise;
}

function readFromStore(db, key) {
  return new Promise((resolve) => {
    try {
      let result = null;
      let hasError = false;
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);

      req.onsuccess = () => {
        result = req.result || null;
      };
      req.onerror = () => {
        hasError = true;
      };
      tx.oncomplete = () => {
        resolve(hasError ? null : result);
      };
      tx.onerror = () => {
        resolve(null);
      };
      tx.onabort = () => {
        resolve(null);
      };
    } catch (error) {
      if (error && error.name === "InvalidStateError") {
        dbInstancePromise = null;
      }
      resolve(null);
    }
  });
}

function writeToStore(db, record) {
  return new Promise((resolve) => {
    try {
      let hasError = false;
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);

      req.onerror = () => {
        hasError = true;
      };
      tx.oncomplete = () => {
        resolve(!hasError);
      };
      tx.onerror = () => {
        resolve(false);
      };
      tx.onabort = () => {
        resolve(false);
      };
    } catch (error) {
      if (error && error.name === "InvalidStateError") {
        dbInstancePromise = null;
      }
      resolve(false);
    }
  });
}

function deleteFromStore(db, key) {
  return new Promise((resolve) => {
    try {
      let hasError = false;
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(key);

      req.onerror = () => {
        hasError = true;
      };
      tx.oncomplete = () => {
        resolve(!hasError);
      };
      tx.onerror = () => {
        resolve(false);
      };
      tx.onabort = () => {
        resolve(false);
      };
    } catch (error) {
      if (error && error.name === "InvalidStateError") {
        dbInstancePromise = null;
      }
      resolve(false);
    }
  });
}

export async function getCachedItem(key, ttlMs = DEFAULT_TTL_MS) {
  if (!isValidKey(key)) {
    return null;
  }

  const effectiveTtl = normalizeTtl(ttlMs);
  const now = Date.now();
  const memRecord = memoryCache.get(key) || null;
  const db = await openCacheDB();

  let dbRecord = null;
  if (db) {
    dbRecord = await readFromStore(db, key);
  }

  const validDbRecord = dbRecord && typeof dbRecord.updatedAt === "number" ? dbRecord : null;
  const validMemRecord = memRecord && typeof memRecord.updatedAt === "number" ? memRecord : null;

  if (validDbRecord && (!validMemRecord || validDbRecord.updatedAt >= validMemRecord.updatedAt)) {
    memoryCache.set(key, validDbRecord);
    return buildCacheResult(validDbRecord, effectiveTtl, now);
  }

  if (validMemRecord) {
    return buildCacheResult(validMemRecord, effectiveTtl, now);
  }

  return null;
}

export async function setCachedItem(key, data) {
  if (!isValidKey(key)) {
    return false;
  }

  const record = {
    key,
    data,
    updatedAt: Date.now()
  };

  memoryCache.set(key, record);

  const db = await openCacheDB();
  if (!db) {
    return false;
  }

  return writeToStore(db, record);
}

export async function clearCachedItem(key) {
  if (!isValidKey(key)) {
    return false;
  }

  memoryCache.delete(key);

  const db = await openCacheDB();
  if (!db) {
    return false;
  }

  return deleteFromStore(db, key);
}