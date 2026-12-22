/**
 * Loading a page's code chunk can fail on a flaky connection (Chrome reports
 * ERR_QUIC_PROTOCOL_ERROR when the HTTP/3 link to the CDN drops). A failed
 * chunk would otherwise show the error screen, so try again a few times —
 * Chrome falls back to a normal connection — and, if it still fails, reload
 * the page once.
 */
const RETRY_DELAYS_MS = [300, 1000, 2500];
const RELOAD_FLAG = 'tamas_chunk_reload_at';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function retryImport<T>(load: () => Promise<T>, delays: readonly number[] = RETRY_DELAYS_MS): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await load();
    } catch (error) {
      lastError = error;
      if (attempt < delays.length) await wait(delays[attempt]!);
    }
  }
  reloadOnceForStaleChunks();
  throw lastError;
}

/** One reload per minute at most, so a site that is really down cannot loop. */
export function reloadOnceForStaleChunks(): void {
  if (typeof window === 'undefined') return;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_FLAG) || 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
  } catch {
    return;
  }
  window.location.reload();
}
