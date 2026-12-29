import { branding } from '../branding.ts';
import { chapters, manualPdf, quickStart } from '../manual.ts';
import { Row, Screen } from '../ui.tsx';

export function Help({ page }: { page: string | null }) {
  if (page === 'quick-start' && quickStart) return <QuickStart card={quickStart} />;
  const at = Number(page) - 1;
  if (chapters[at]) return <Chapter at={at} />;
  return (
    <Screen title="Help">
      {quickStart && (
        <nav className="rows" aria-label="Quick start"><Row href="/help/quick-start" title="Quick-start card" detail="The whole month on one page" icon="check" goes /></nav>
      )}
      <section>
        <h2>User manual</h2>
        <nav className="rows" aria-label="User manual">{chapters.map((c, i) => <Row key={c.title} href={`/help/${i + 1}`} title={`${i + 1}. ${c.title}`} goes />)}</nav>
        <a className="button" href={manualPdf} download={`${branding.shortName} user manual.pdf`}>Save the whole manual as a PDF</a>
        <p className="hint">The PDF is for printing or keeping. The names and amounts in the pictures are invented.</p>
      </section>
    </Screen>
  );
}

function Chapter({ at }: { at: number }) {
  const { title, html } = chapters[at]!;
  const next = chapters[at + 1];
  return (
    <Screen title={title} back="/help">
      {/* Our own text, built into the app. Nothing a person typed ever gets here. */}
      <section className="manual" dangerouslySetInnerHTML={{ __html: html }} />
      {next && <a className="button" href={`#/help/${at + 2}`}>Next: {next.title}</a>}
    </Screen>
  );
}

const QuickStart = ({ card }: { card: NonNullable<typeof quickStart> }) => (
  <Screen title="Quick-start card" back="/help">
    <a href={card.picture} target="_blank" rel="noreferrer"><img className="quick-start" src={card.picture} alt="The quick-start card. The same steps are in the user manual, in words." /></a>
    {card.pdf && <a className="button" href={card.pdf} download={`${branding.shortName} quick-start card.pdf`}>Save the card as a PDF</a>}
  </Screen>
);
