import { branding } from '../branding.ts';
import { chapters, manualPdf, quickStart } from '../manual.ts';
import { Row, Screen } from '../ui.tsx';

export function Help({ page }: { page: string | null }) {
  if (page === 'quick-start') return <QuickStart />;
  const at = Number(page) - 1;
  if (chapters[at]) return <Chapter at={at} />;
  return (
    <Screen title="Help">
      <nav className="rows" aria-label="Quick start"><Row href="/help/quick-start" title="Quick-start card" detail="The whole month on one page" icon="check" goes /></nav>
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

const QuickStart = () => (
  <Screen title="Quick-start card" back="/help">
    <img className="quick-start" src={quickStart} width="2550" height="3300" alt="The quick-start card. The same steps are in the user manual, in words." />
    <p className="hint">On a phone, spread two fingers to make it bigger. The same steps, in more detail, are in the user manual.</p>
    <a className="button" href={quickStart} download={`${branding.shortName} quick-start card.png`}>Save the card to print it</a>
  </Screen>
);
