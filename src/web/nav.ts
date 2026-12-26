export const go = (path: string) => { window.location.hash = path; };

/** Setup, catch-up and the session send people to ordinary forms. This remembers where to come back to. */
let origin: string | null = null;
export const comeBackTo = (path: string | null) => { origin = path; };
export const backTo = (usual: string) => origin ?? usual;

const PRACTICE = 'duewright-practice';
/** Only a flag for this tab. No household data is kept on the device. */
export const isPracticing = () => sessionStorage.getItem(PRACTICE) === '1';
export const setPracticing = (on: boolean) => (on ? sessionStorage.setItem(PRACTICE, '1') : sessionStorage.removeItem(PRACTICE));

/** A one-off that will come back, handed to the bill form. Kept in memory only. */
let draft: { name: string; cents: number } | null = null;
export const setDraft = (d: typeof draft) => { draft = d; };
export const takeDraft = () => { const d = draft; draft = null; return d; };
/** For paying twice with one press after a lost connection: the server records each name once. */
export const newPaymentId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
