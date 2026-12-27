import type pg from "pg";

export const REAPER_LOCK_ID = 71002;
export const REAPER_BATCH_SIZE = 100;
export const REAPER_MAX_ITERATIONS = 30;
export const REAPER_INTERVAL_MS = 15 * 60 * 1000;

export interface ReaperResult {
  skipped: boolean;
  deletedSessions: number;
  deletedIpLimits: number;
}

export async function runExpiredSessionReaper(pool: pg.Pool): Promise<ReaperResult> {
  const client = await pool.connect();
  let lockAcquired = false;

  try {
    const lockRes = await client.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS acquired",
      [REAPER_LOCK_ID],
    );
    lockAcquired = lockRes.rows[0]?.acquired === true;
    if (!lockAcquired) {
      return { skipped: true, deletedSessions: 0, deletedIpLimits: 0 };
    }

    let deletedSessions = 0;
    for (let i = 0; i < REAPER_MAX_ITERATIONS; i++) {
      const delRes = await client.query(
        `DELETE FROM refergo_ops.demo_sessions
         WHERE id IN (
           SELECT id
           FROM refergo_ops.demo_sessions
           WHERE expires_at <= NOW()
           ORDER BY expires_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )`,
        [REAPER_BATCH_SIZE],
      );
      const count = delRes.rowCount ?? 0;
      deletedSessions += count;
      if (count < REAPER_BATCH_SIZE) {
        break;
      }
    }

    let deletedIpLimits = 0;
    for (let i = 0; i < REAPER_MAX_ITERATIONS; i++) {
      const delRes = await client.query(
        `DELETE FROM refergo_ops.ip_session_limits
         WHERE (ip_hash, window_start) IN (
           SELECT ip_hash, window_start
           FROM refergo_ops.ip_session_limits
           WHERE expires_at <= NOW()
           ORDER BY expires_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )`,
        [REAPER_BATCH_SIZE],
      );
      const count = delRes.rowCount ?? 0;
      deletedIpLimits += count;
      if (count < REAPER_BATCH_SIZE) {
        break;
      }
    }

    return { skipped: false, deletedSessions, deletedIpLimits };
  } finally {
    if (lockAcquired) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [REAPER_LOCK_ID]);
      } catch {
        // Ignore unlock errors on broken connections; PG releases session locks on disconnect.
      }
    }
    client.release();
  }
}
