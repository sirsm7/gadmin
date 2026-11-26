let activeClient = null;
let activeChannel = null;
let lifecycleListenersBound = false;
let currentHandlers = {
  onRemoteChange: null,
  onReconnectSync: null
};

const recordTimestampCache = new Map();

function shouldApplyChange(eventType, newRecord, oldRecord) {
  if (eventType === "DELETE") {
    const delKey = (oldRecord && (oldRecord.org_unit_path || oldRecord.id)) || null;
    if (delKey) {
      recordTimestampCache.delete(delKey);
    }
    return true;
  }

  if (!newRecord) {
    return false;
  }

  const recordKey = newRecord.org_unit_path || newRecord.id;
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

async function subscribeOUChannel(schemaName) {
  if (!activeClient) {
    return;
  }

  if (activeChannel) {
    try {
      await activeClient.removeChannel(activeChannel);
    } catch (_) {
      activeChannel = null;
    }
    activeChannel = null;
  }

  activeChannel = activeClient
    .channel(`realtime_${schemaName}_gadmin_senarai_ou`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: schemaName,
        table: "gadmin_senarai_ou"
      },
      (payload) => {
        const applied = shouldApplyChange(payload.eventType, payload.new, payload.old);
        if (applied && typeof currentHandlers.onRemoteChange === "function") {
          currentHandlers.onRemoteChange(payload);
        }
      }
    )
    .subscribe();
}

function bindCrossDeviceLifecycle(schemaName) {
  if (lifecycleListenersBound) {
    return;
  }

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible") {
      const state = activeChannel ? activeChannel.state : "closed";
      if (state !== "joined" && state !== "joining") {
        await subscribeOUChannel(schemaName);
      }
      if (typeof currentHandlers.onReconnectSync === "function") {
        currentHandlers.onReconnectSync();
      }
    }
  });

  window.addEventListener("online", async () => {
    await subscribeOUChannel(schemaName);
    if (typeof currentHandlers.onReconnectSync === "function") {
      currentHandlers.onReconnectSync();
    }
  });

  lifecycleListenersBound = true;
}

export async function initRealtimeSync({ supabaseClient = null, onRemoteChange = null, onReconnectSync = null } = {}) {
  const env = await window.ENV_READY;
  const schemaName = env.SUPABASE_SCHEMA || "gadmin_data";

  currentHandlers.onRemoteChange = onRemoteChange;
  currentHandlers.onReconnectSync = onReconnectSync;

  if (supabaseClient) {
    activeClient = supabaseClient;
  } else if (!activeClient) {
    activeClient = window.supabase.createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      db: {
        schema: schemaName
      }
    });
  }

  await subscribeOUChannel(schemaName);
  bindCrossDeviceLifecycle(schemaName);

  return activeChannel;
}

export async function teardownRealtimeSync() {
  if (activeClient && activeChannel) {
    try {
      await activeClient.removeChannel(activeChannel);
    } catch (_) {
      activeChannel = null;
    }
  }
  activeChannel = null;
  recordTimestampCache.clear();
}