import source from '../../docs/manual/manual.html?raw';
import pdf from '../../docs/duewright-user-manual.pdf?url';

const found = import.meta.glob<string>('../../docs/manual/pictures/*.webp', { eager: true, query: '?url', import: 'default' });
const pictures = new Map(Object.entries(found).map(([path, url]) => [path.split('/').at(-1)!, url]));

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

export { default as quickStart } from '../../docs/quick-start/duewright-quick-start.png?url';
