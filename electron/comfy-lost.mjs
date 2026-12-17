// Tells when ComfyUI has lost a job, so a night run never waits forever (#172).
// A job that is in neither /history nor /queue (running or waiting) is gone: ComfyUI restarted,
// someone cleared the queue, or the job was deleted. One miss can be the moment between the two
// lists, so a job counts as lost only after LOST_AFTER misses in a row.

export const LOST_AFTER = 3;

/** true when /queue answers and the job is in neither list; false when it is there or the answer is unclear. */
export async function missingFromQueue(fetcher, base, id) {
  try {
    const res = await fetcher(`${base}/queue`);
    if (res && res.ok === false) return false;
    const queue = await res.json();
    const lists = [queue?.queue_running, queue?.queue_pending];
    if (!lists.every(Array.isArray)) return false;
    return !lists.flat().some((item) => Array.isArray(item) && item[1] === id);
  } catch {
    return false;
  }
}

/** Counts misses for one job. check() returns true once the job is lost. seen() resets after it shows up again. */
export function lostWatch(fetcher, base, id, after = LOST_AFTER) {
  let misses = 0;
  return {
    async check() {
      misses = (await missingFromQueue(fetcher, base, id)) ? misses + 1 : 0;
      return misses >= after;
    },
    seen() { misses = 0; },
  };
}

export const lostMessage = (label) => `ComfyUI lost ${label}: it is not running, not waiting and not finished (ComfyUI may have restarted or its queue was cleared). Make it again.`;
