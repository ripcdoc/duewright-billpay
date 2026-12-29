/**
 * Makes docs/duewright-user-manual.pdf from docs/manual/manual.html, and the small pictures the app's Help page uses.
 * Take the full pictures first:
 *   npm run build && node scripts/screenshots.ts /tmp/manual && node scripts/manual.ts /tmp/manual
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const shots = process.argv[2];
if (!shots) throw new Error('Say which folder has the pictures, like: node scripts/manual.ts /tmp/manual');
const out = resolve(process.argv[3] ?? 'docs/duewright-user-manual.pdf');
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const filled = resolve('docs/manual/.filled.html');
writeFileSync(filled, readFileSync('docs/manual/manual.html', 'utf8').replaceAll('SHOTS', pathToFileURL(resolve(shots)).href).replace('VERSION', version));

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(filled).href);
  const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
  if (broken.length) throw new Error(`Missing pictures: ${broken.join(', ')}`);
  // Cropped as in the PDF, and small enough for a phone.
  const small = resolve('docs/manual/pictures');
  rmSync(small, { recursive: true, force: true });
  mkdirSync(small);
  for (const figure of await page.locator('figure div').all()) {
    const box = (await figure.boundingBox())!;
    const name = basename(new URL((await figure.locator('img').getAttribute('src'))!).pathname, '.png');
    const png = readFileSync(join(resolve(shots), 'phone', `${name}.png`)).toString('base64');
    const webp = await page.evaluate(async ([data, shape]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = Math.min(Math.round(600 * Number(shape)), Math.round((600 * image.height) / image.width));
      canvas.getContext('2d')!.drawImage(image, 0, 0, 600, (600 * image.height) / image.width);
      return canvas.toDataURL('image/webp', 0.8).split(',')[1]!;
    }, [png, String(box.height / box.width)]);
    writeFileSync(join(small, `${name}.webp`), Buffer.from(webp, 'base64'));
  }
  await page.evaluate(() => {
    document.querySelectorAll('section').forEach((s, i) => {
      const h1 = s.querySelector('h1')!;
      const line = document.createElement('li');
      line.innerHTML = `<a href="#c${i + 1}"><b>${i + 1}</b><span></span><i>0</i></a>`;
      line.querySelector('span')!.textContent = h1.textContent;
      document.querySelector('.toc')!.append(line);
      s.id = `c${i + 1}`;
      h1.insertAdjacentHTML('afterbegin', `<span>Chapter ${i + 1}</span>`);
    });
  });
  // Each chapter starts on a new page, so counting the pages of each part gives the page numbers.
  const parts = await page.locator('body > *').count();
  let at = 1;
  // The first page has no margins, which is only right for the cover.
  const plain = '@page :first { margin: 0.65in 0.8in 0.75in; }';
  for (let part = 0; part < parts; part++) {
    await page.evaluate(([n, start]) => {
      [...document.body.children].forEach((e, i) => { (e as HTMLElement).style.display = i === n ? '' : 'none'; });
      const id = document.body.children[n!]!.id;
      if (id) document.querySelector(`.toc a[href="#${id}"] i`)!.textContent = String(start);
    }, [part, at]);
    if (part === 1) await page.evaluate((css) => { const s = document.createElement('style'); s.id = 'counting'; s.textContent = css; document.head.append(s); }, plain);
    const alone = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
    at += alone.match(/\/Type\s*\/Page\b/g)!.length;
  }
  await page.evaluate(() => { document.getElementById('counting')!.remove(); for (const e of document.body.children) (e as HTMLElement).style.display = ''; });
  const pdf = await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true, tagged: true, outline: true });
  const pages = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)!.length;
  if (pages !== at - 1) throw new Error(`The contents page counted ${at - 1} pages, but there are ${pages}.`);
  console.log(`${out}: ${pages} pages, ${(pdf.length / 1e6).toFixed(1)} MB`);
} finally {
  await browser.close();
  rmSync(filled);
}
