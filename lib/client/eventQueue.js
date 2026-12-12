import { ApiError, sendEventsBatch } from "./api.js";
import { getEventQueue, getNextSeq, setEventQueue } from "./storage.js";

export const DEFAULT_MAX_BATCH_BYTES = 50 * 1024;

function utf8ByteLength(str) {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str).length;
  }
  return Buffer.byteLength(str, "utf8");
}

function defaultEventId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Slice a batch of events from the front of the queue keeping total JSON payload
 * strictly under maxBatchBytes (50 KB by default, also under 64 KB keepalive cap).
 */
export function selectNextBatch(queue, maxBatchBytes = DEFAULT_MAX_BATCH_BYTES) {
  if (!Array.isArray(queue) || queue.length === 0) {
    return [];
  }

  const batch = [];
  for (const item of queue) {
    const candidate = [...batch, item];
    const size = utf8ByteLength(JSON.stringify({ events: candidate }));
    if (size > maxBatchBytes && batch.length > 0) {
      break;
    }
    batch.push(item);
    if (size >= maxBatchBytes) {
      break;
    }
  }
  return batch;
}

/**
 * Persistent single-flight event queue stored in localStorage under sessionId.
 */
export function createEventQueue({
  sessionId,
  token,
  storage,
  sendBatchFn = sendEventsBatch,
  onServerSync,
  onAlreadySubmitted,
  generateId = defaultEventId,
  maxBatchBytes = DEFAULT_MAX_BATCH_BYTES,
  retryDelayMs = 300,
}) {
  let activeFlush = null;
  let effectiveMaxBatchBytes = maxBatchBytes;

  function enqueue(type, payload, clientTs) {
    const event = {
      clientEventId: generateId(),
      seq: getNextSeq(sessionId, storage),
      type,
      clientTs: Math.round(clientTs),
      payload,
    };
    const current = getEventQueue(sessionId, storage);
    current.push(event);
    setEventQueue(sessionId, current, storage);
    return event;
  }

  function removeHandledIds(handledIds) {
    if (!handledIds || handledIds.size === 0) {
      return;
    }
    const current = getEventQueue(sessionId, storage);
    const remaining = current.filter(
      (item) => !handledIds.has(item.clientEventId)
    );
    setEventQueue(sessionId, remaining, storage);
  }

  async function flushOnce({ keepalive = false } = {}) {
    if (activeFlush) {
      return activeFlush;
    }

    const run = async () => {
      const queue = getEventQueue(sessionId, storage);
      if (queue.length === 0) {
        return { ok: true, remaining: 0 };
      }

      const batch = selectNextBatch(queue, effectiveMaxBatchBytes);
      try {
        const res = await sendBatchFn(token, batch, { keepalive });
        if (typeof res?.serverNow === "number") {
          onServerSync?.(res.serverNow);
        }

        const handled = new Set(res?.accepted ?? []);
        for (const rej of res?.rejected ?? []) {
          if (rej?.clientEventId) {
            handled.add(rej.clientEventId);
          }
        }
        removeHandledIds(handled);

        return {
          ok: true,
          remaining: getEventQueue(sessionId, storage).length,
        };
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.status === 409) {
            onAlreadySubmitted?.();
            return { ok: false, alreadySubmitted: true, retryable: false };
          }
          if (err.status === 413 && batch.length > 1) {
            effectiveMaxBatchBytes = Math.max(
              1024,
              Math.floor(effectiveMaxBatchBytes / 2)
            );
            return {
              ok: true,
              remaining: getEventQueue(sessionId, storage).length,
            };
          }
          if (err.status === 400 || err.status === 413) {
            // Rejected batch or oversized single event must not block queue forever.
            removeHandledIds(new Set(batch.map((item) => item.clientEventId)));
            return {
              ok: true,
              remaining: getEventQueue(sessionId, storage).length,
            };
          }
          if (err.status >= 400 && err.status < 500) {
            return { ok: false, status: err.status, retryable: false };
          }
        }
        return { ok: false, retryable: true, error: err };
      }
    };

    activeFlush = run().finally(() => {
      activeFlush = null;
    });
    return activeFlush;
  }

  /**
   * Wait for any running flush, then send all queued events up to maxAttempts
   * transient failures before allowing submission to proceed.
   */
  async function flushAllBeforeSubmit({ maxAttempts = 3 } = {}) {
    if (activeFlush) {
      await activeFlush;
    }

    let transientFailures = 0;

    while (getEventQueue(sessionId, storage).length > 0) {
      const result = await flushOnce({ keepalive: false });
      if (result.alreadySubmitted) {
        return { completed: true, alreadySubmitted: true };
      }
      if (result.ok) {
        transientFailures = 0;
        continue;
      }
      if (!result.retryable) {
        return { completed: false, fatalStatus: result.status };
      }

      transientFailures += 1;
      if (transientFailures >= maxAttempts) {
        return { completed: false, gaveUpAfterRetries: true };
      }
      if (retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }

    return { completed: true };
  }

  return {
    enqueue,
    flushOnce,
    flushAllBeforeSubmit,
    getQueue: () => getEventQueue(sessionId, storage),
  };
}
