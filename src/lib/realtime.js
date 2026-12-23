import { getEnv, getSupabase } from "./config.js";

const DEFAULT_SCHEMA = "gadmin_data";
const TABLE_NAME = "gadmin_senarai_ou";
const REMOTE_CHANGE_DEBOUNCE_MS = 400;

let activeClient = null;
let activeChannel = null;
let visibilityHandler = null;
let onlineHandler = null;
let remoteDebounceTimer = null;
let pendingPayload = null;
let lifecycleToken = 0;
let subscribeSeq = 0;
let currentHandlers = {
  onRemoteChange: null,
  onReconnectSync: null
};

const recordTimestampCache = new Map();

function invokeSafe(handler, payload) {
  if (typeof handler !== "function") {
    return;
  }
  try {
    const result = payload === undefined ? handler() : handler(payload);
    if (result && typeof result.catch === "function") {
      result.catch(() => null);
    }
  } catch {
    return;
  }
}

function clearRemoteDebounce() {
  if (remoteDebounceTimer !== null) {
    window.clearTimeout(remoteDebounceTimer);
    remoteDebounceTimer = null;
  }
  pendingPayload = null;
}

function scheduleRemoteChange(payload, token) {
  pendingPayload = payload;
  if (remoteDebounceTimer !== null) {
    window.clearTimeout(remoteDebounceTimer);
  }
  remoteDebounceTimer = window.setTimeout(() => {
    remoteDebounceTimer = null;
    const latestPayload = pendingPayload;
    pendingPayload = null;
    if (token !== lifecycleToken) {
      return;
    }
    invokeSafe(currentHandlers.onRemoteChange, latestPayload);
  }, REMOTE_CHANGE_DEBOUNCE_MS);
}

function shouldApplyChange(eventType, newRecord, oldRecord) {
  if (eventType === "DELETE") {
    const delKey = oldRecord && (oldRecord.id || oldRecord.org_unit_path);
    if (delKey) {
      recordTimestampCache.delete(delKey);
    }
    return true;
  }

  if (!newRecord) {
    return false;
  }

  const recordKey = newRecord.id || newRecord.org_unit_path;
  if (!recordKey) {
    return true;
  }

  const incomingUpdatedAt = newRecord.updated_at ? Date.parse(newRecord.updated_at) : NaN;
  const cachedUpdatedAt = recordTimestampCache.get(recordKey);

  if (!Number.isNaN(incomingUpdatedAt) && typeof cachedUpdatedAt === "number") {
    if (incomingUpdatedAt < cachedUpdatedAt) {
      return false;
    }
  }

  if (!Number.isNaN(incomingUpdatedAt)) {
    recordTimestampCache.set(recordKey, incomingUpdatedAt);
  }

  return true;
}

async function safeRemoveChannel(client, channel) {
  if (!client || !channel) {
    return;
  }
  try {
    await client.removeChannel(channel);
  } catch {
    return;
  }
}

async function subscribeOUChannel(client, schemaName, token) {
  if (!client || token !== lifecycleToken) {
    return null;
  }

  const currentSubSeq = ++subscribeSeq;

  if (activeChannel) {
    const previousChannel = activeChannel;
    activeChannel = null;
    await safeRemoveChannel(client, previousChannel);
  }

  if (token !== lifecycleToken || currentSubSeq !== subscribeSeq) {
    return null;
  }

  const channel = client
    .channel(`realtime_${schemaName}_${TABLE_NAME}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: schemaName,
        table: TABLE_NAME
      },
      (payload) => {
        if (!payload || token !== lifecycleToken) {
          return;
        }
        if (shouldApplyChange(payload.eventType, payload.new, payload.old)) {
          scheduleRemoteChange(payload, token);
        }
      }
    )
    .subscribe();

  if (token !== lifecycleToken || currentSubSeq !== subscribeSeq) {
    await safeRemoveChannel(client, channel);
    return null;
  }

  activeChannel = channel;
  return channel;
}

function unbindCrossDeviceLifecycle() {
  if (visibilityHandler) {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
  if (onlineHandler) {
    window.removeEventListener("online", onlineHandler);
    onlineHandler = null;
  }
}

function bindCrossDeviceLifecycle(client, schemaName, token) {
  unbindCrossDeviceLifecycle();

  visibilityHandler = () => {
    if (token !== lifecycleToken || document.visibilityState !== "visible") {
      return;
    }
    const state = activeChannel ? activeChannel.state : "closed";
    if (state !== "joined" && state !== "joining") {
      void subscribeOUChannel(client, schemaName, token);
    }
    invokeSafe(currentHandlers.onReconnectSync);
  };

  onlineHandler = () => {
    if (token !== lifecycleToken) {
      return;
    }
    void subscribeOUChannel(client, schemaName, token);
    invokeSafe(currentHandlers.onReconnectSync);
  };

  document.addEventListener("visibilitychange", visibilityHandler);
  window.addEventListener("online", onlineHandler);
}

export async function initRealtimeSync({
  supabaseClient = null,
  onRemoteChange = null,
  onReconnectSync = null
} = {}) {
  clearRemoteDebounce();
  unbindCrossDeviceLifecycle();

  const previousClient = activeClient;
  const previousChannel = activeChannel;
  activeChannel = null;

  const token = ++lifecycleToken;
  subscribeSeq += 1;

  currentHandlers = {
    onRemoteChange: typeof onRemoteChange === "function" ? onRemoteChange : null,
    onReconnectSync: typeof onReconnectSync === "function" ? onReconnectSync : null
  };

  if (previousClient && previousChannel) {
    await safeRemoveChannel(previousClient, previousChannel);
  }

  if (token !== lifecycleToken) {
    return null;
  }

  let env;
  let client;
  try {
    env = await getEnv();
    if (token !== lifecycleToken) {
      return null;
    }
    client = supabaseClient || (await getSupabase());
  } catch (error) {
    if (token === lifecycleToken) {
      activeClient = null;
      currentHandlers = {
        onRemoteChange: null,
        onReconnectSync: null
      };
    }
    throw error;
  }

  if (token !== lifecycleToken) {
    return null;
  }

  const schemaName = env.SUPABASE_SCHEMA || DEFAULT_SCHEMA;
  activeClient = client;
  recordTimestampCache.clear();

  const channel = await subscribeOUChannel(client, schemaName, token);
  if (token !== lifecycleToken) {
    return null;
  }

  bindCrossDeviceLifecycle(client, schemaName, token);
  return channel;
}

export async function teardownRealtimeSync() {
  lifecycleToken += 1;
  subscribeSeq += 1;
  clearRemoteDebounce();
  unbindCrossDeviceLifecycle();
  recordTimestampCache.clear();

  const client = activeClient;
  const channel = activeChannel;
  activeClient = null;
  activeChannel = null;
  currentHandlers = {
    onRemoteChange: null,
    onReconnectSync: null
  };

  await safeRemoveChannel(client, channel);
}