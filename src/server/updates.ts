const LATEST = 'https://api.github.com/repos/ripcdoc/duewright-billpay/releases/latest';
const RECHECK_MS = 23 * 3_600_000;

/** What is known about newer releases. `newer` is null when this is the newest one, or when nothing has been checked yet. */
export type UpdateStatus = { checkedAt: string | null; newer: string | null };

const parts = (version: string) => version.split('.').map(Number) as [number, number, number];
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [parts(version), parts(than)];
  const i = a.findIndex((n, at) => n !== b[at]);
  return i !== -1 && a[i]! > b[i]!;
}

/** The newest released version, such as "1.2.3". Only asks a question: nothing about this household or this copy is sent. */
export async function newestRelease(get: typeof fetch = fetch): Promise<string> {
  const res = await get(LATEST, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'duewright' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const { tag_name: tag } = await res.json() as { tag_name?: unknown };
  const version = typeof tag === 'string' ? /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1] : undefined;
  if (!version) throw new Error('GitHub gave no version');
  return version;
}

/** Looks for a newer release about once a day. It only tells: it never downloads or installs anything. See self-update.ts for the button. */
export function updateChecker(current: string, get: typeof fetch = fetch) {
  let status: UpdateStatus = { checkedAt: null, newer: null };
  return {
    status: () => status,
    /** Safe to call often. Without an answer it keeps what it knew, and the next call tries again. */
    async check(now = new Date()): Promise<void> {
      if (status.checkedAt && now.getTime() - Date.parse(status.checkedAt) < RECHECK_MS) return;
      try {
        const newest = await newestRelease(get);
        status = { checkedAt: now.toISOString(), newer: isNewer(newest, current) ? newest : null };
      } catch {
        // Not worth a warning: a server without internet access is a fine way to run this.
      }
    },
  };
}
