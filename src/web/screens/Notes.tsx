import { useState } from 'react';
import type { BillNote } from '../../server/store.ts';
import { backTo } from '../nav.ts';
import { count, EmptyState, Field, Form, Problem, Row, Screen, showDate, TextArea, useApp, useSave } from '../ui.tsx';

const notesOn = (notes: BillNote[], key: string) => notes.filter((n) => n.key === key);
const short = (text: string) => (text.length > 90 ? `${text.slice(0, 88).trimEnd()}…` : text);

/** The newest note, and the way to the rest. Shown at the top of a bill or card, so it is seen before a call or a payment. */
export function NotesRow({ kind, id }: { kind: 'bill' | 'card'; id: string }) {
  const { state } = useApp();
  const mine = notesOn(state.billNotes, `${kind}:${id}`);
  return (
    <div className="rows">
      <Row href={`/notes/${kind}/${id}`} icon="list" title={mine.length ? count(mine.length, 'dated note') : 'Add a dated note'} goes
        detail={mine[0] ? `${showDate(mine[0].notedOn)}: ${short(mine[0].note)}` : 'What was said on a call, or what changed'} />
    </div>
  );
}

/** Adds a note to `about`, or corrects the `old` one. */
function NoteForm({ about, old, onDone }: { about: string; old?: BillNote; onDone: () => void }) {
  const { state } = useApp();
  const { busy, error, setError, save } = useSave();
  const [note, setNote] = useState(old?.note ?? '');
  const [notedOn, setNotedOn] = useState(old?.notedOn ?? state.today);
  return (
    <Form busy={busy} error={error} action={old ? 'Save the correction' : 'Add this note'} onSubmit={() => {
      if (!note.trim()) return setError('Write the note first.');
      if (note.trim().length > 2000) return setError('That is too long for one note. Split it in two.');
      if (!notedOn) return setError('Enter the date.');
      const text = { note: note.trim(), notedOn };
      void save(old ? 'PUT' : 'POST', old ? `/api/bill-notes/${old.id}` : '/api/bill-notes', old ? text : { key: about, ...text }, onDone);
    }}>
      <TextArea label="What happened?" hint="For example: called, they waived the fee. Never write a password here." value={note} onValue={setNote} />
      <Field label="When?" type="date" max={state.today} value={notedOn} onValue={setNotedOn} />
    </Form>
  );
}

function NoteCard({ note: n }: { note: BillNote }) {
  const { busy, error, save } = useSave();
  const [editing, setEditing] = useState(false);
  return (
    <article className="card">
      <p><strong>{showDate(n.notedOn)}</strong> · {n.notedBy}</p>
      <p className="notes">{n.note}</p>
      <details open={editing} onToggle={(e) => setEditing(e.currentTarget.open)}>
        <summary aria-label={`Correct or remove the note from ${showDate(n.notedOn)}`}>Correct or remove</summary>
        <NoteForm about={n.key} old={n} onDone={() => setEditing(false)} />
        <Problem text={error} />
        <button disabled={busy} onClick={() => void save('POST', `/api/bill-notes/${n.id}/remove`, undefined)}>Remove this note</button>
        <p className="hint">What it said is kept under More, History.</p>
      </details>
    </article>
  );
}

/** Everything noted about one bill or card, newest first. */
export function Notes({ kind, id }: { kind: string; id: string }) {
  const { state } = useApp();
  const [added, setAdded] = useState(0);
  const item = (kind === 'card' ? state.cards : state.bills).find((x) => x.id === id);
  const back = `/${kind === 'card' ? 'cards' : 'bills'}/${id}`;
  if (!item) return <Screen title="Not found" back="/bills"><p>It may have been removed.</p></Screen>;
  const mine = notesOn(state.billNotes, `${kind}:${id}`);
  return (
    <Screen title={`Notes on ${item.name}`} back={backTo(back)}>
      <NoteForm key={added} about={`${kind}:${id}`} onDone={() => setAdded((n) => n + 1)} />
      <p role="status">{added > 0 && '✓ Added.'}</p>
      {mine.length === 0 && <EmptyState>No notes yet. Write down who you spoke to and what was agreed.</EmptyState>}
      {mine.map((n) => <NoteCard key={n.id} note={n} />)}
    </Screen>
  );
}
