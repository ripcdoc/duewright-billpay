const LATEST = 'https://api.github.com/repos/ripcdoc/duewright-billpay/releases/latest';
/** The checks that run on a release before it is ready. */
const passed = (version: string) =>
  `https://api.github.com/repos/ripcdoc/duewright-billpay/actions/workflows/release.yml/runs?branch=v${version}&event=push&status=success&per_page=1`;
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
  const version = await ask(LATEST, get).then(({ tag_name: tag }) => (typeof tag === 'string' ? /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1] : undefined));
  if (!version) throw new Error('GitHub gave no version');
  return version;
}
/** Whether a release finished its own tests. It is published first, and tested right after that. */
export async function hasPassed(version: string, get: typeof fetch = fetch): Promise<boolean> {
  return Number((await ask(passed(version), get)).total_count) > 0;
}
async function ask(url: string, get: typeof fetch): Promise<Record<string, unknown>> {
  const res = await get(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'duewright' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return await res.json() as Record<string, unknown>;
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
        const newer = isNewer(newest, current) ? newest : null;
        // Not ready yet, or it failed. The next call asks again, and until then nothing is offered.
        if (newer && !await hasPassed(newer, get)) return;
        status = { checkedAt: now.toISOString(), newer };
      } catch {
        // Not worth a warning: a server without internet access is a fine way to run this.
      }
    },
  };
}
