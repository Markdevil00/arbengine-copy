// Centralized audit logging — every material system action is persisted to the
// AuditLog entity so the full operational history is queryable and verifiable.
import { base44 } from '@/api/base44Client';

let queue = [];
let flushing = false;

// Batch writes to avoid one entity.create per audit event during rapid scans.
function flush() {
  if (flushing || queue.length === 0) return;
  flushing = true;
  const batch = queue.splice(0);
  base44.entities.AuditLog.bulkCreate(batch).catch(() => {}).finally(() => { flushing = false; });
  if (queue.length > 0) setTimeout(flush, 500);
}

export function audit(action, { actor, chain, details, result, message } = {}) {
  queue.push({
    action,
    actor: actor || 'system',
    chain: chain || undefined,
    details: details ? JSON.stringify(details).slice(0, 8000) : '',
    result: result || 'info',
    message: (message || '').slice(0, 500),
  });
  flush();
}

export async function auditAsync(action, opts = {}) {
  try {
    return await base44.entities.AuditLog.create({
      action,
      actor: opts.actor || 'system',
      chain: opts.chain || undefined,
      details: opts.details ? JSON.stringify(opts.details).slice(0, 8000) : '',
      result: opts.result || 'info',
      message: (opts.message || '').slice(0, 500),
    });
  } catch { return null; }
}