import source from '../../docs/manual/manual.html?raw';
import pdf from '../../docs/duewright-user-manual.pdf?url';

const files = (found: Record<string, unknown>) => Object.entries(found).map(([path, url]) => [path.split('/').at(-1)!, url as string] as const);
const pictures = new Map(files(import.meta.glob('../../docs/manual/pictures/*.webp', { eager: true, query: '?url', import: 'default' })));

/** The names the printed manual uses for its parts, and what the app calls the same thing. */
const CLASSES: Record<string, string> = { side: 'beside', shots: 'beside', tip: 'notice', care: 'notice' };

/** The user manual, one chapter at a time. It is the same file the PDF is made from, so there is only one text to keep current. */
export const chapters = [...new DOMParser().parseFromString(source, 'text/html').querySelectorAll('section')].map((section) => {
  const heading = section.querySelector('h1')!;
  heading.remove();
  for (const [from, to] of Object.entries(CLASSES)) section.querySelectorAll(`.${from}`).forEach((e) => e.classList.replace(from, to));
  section.querySelectorAll('img').forEach((img) => {
    const picture = pictures.get(img.getAttribute('src')!.split('/').at(-1)!.replace('.png', '.webp'));
    if (picture) img.setAttribute('src', picture);
    else img.closest('figure')?.remove();
  });
  return { title: heading.textContent!, html: section.innerHTML };
});
export const manualPdf = pdf;

/** The quick-start card appears in Help as soon as its picture is in docs/quick-start. The PDF beside it is for printing. */
const cardFiles = files(import.meta.glob('../../docs/quick-start/duewright-quick-start.{png,webp,svg,pdf}', { eager: true, query: '?url', import: 'default' }));
const picture = cardFiles.find(([name]) => !name.endsWith('.pdf'))?.[1];
export const quickStart = picture ? { picture, pdf: cardFiles.find(([name]) => name.endsWith('.pdf'))?.[1] ?? null } : null;
