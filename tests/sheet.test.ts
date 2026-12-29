import { readdirSync, readFileSync } from 'node:fs';
import { expect, describe, it } from 'vitest';
import { readCsv, readSheet, unusedColumns } from '../src/import/sheet.ts';
import { billInput, testServer } from './server.ts';

const HEAD = 'Name,Amount,Next due date,How often,Importance,Save ahead,Autopay,Website,Phone,Notes';
const one = (row: string) => readSheet(`${HEAD}\n${row}`)[0]!;

describe('reading a spreadsheet', () => {
  it('reads quoted cells, and keeps the line number after a line break inside one', () => {
    expect(readCsv('\uFEFFa,"b, ""c"""\r\n\r\n"two\r\nlines",x\r\nlast,1')).toEqual([
      { line: 1, cells: ['a', 'b, "c"'] }, { line: 3, cells: ['two\nlines', 'x'] }, { line: 5, cells: ['last', '1'] },
    ]);
    expect(() => readCsv('a,"b')).toThrow('never closed');
  });
  it('reads a full row, and fills in what is left out', () => {
    expect(one('Sample tax,"$1,200.50 ",2/28/2030,yearly,First,yes,x,example.com,555-0100,"Pay online, not by mail"').bill).toEqual({
      name: 'Sample tax', expectedCents: 120_050, nextDue: '2030-02-28', everyMonths: 12, everyWeeks: null, priority: 'survival', saveAhead: true, autopay: true,
      website: 'https://example.com', phone: '555-0100', notes: 'Pay online, not by mail',
    });
    expect(one('Sample gym,20,2030-01-05').bill).toMatchObject({ everyMonths: 1, priority: 'required', saveAhead: false, autopay: false, website: null });
    expect(['once', 'every 4 months', '6', 'Quarterly'].map((o) => one(`Sample,1,2030-01-05,${o}`).bill!.everyMonths)).toEqual([null, 4, 6, 3]);
  });
  it('does not save ahead for a monthly bill', () => {
    expect(one('Sample,1,2030-01-05,monthly,,yes').bill!.saveAhead).toBe(false);
  });
  it('explains every problem instead of guessing', () => {
    expect(one('Sample,lots,2030-02-30,sometimes,vital,maybe').problems).toHaveLength(5);
    expect(one('Sample,-5,2030-01-05').problems).toHaveLength(1);
    expect(one(',5,2030-01-05').problems).toEqual(['There is no name.']);
    expect(readSheet(`${HEAD}\nSame,1,2030-01-05\nsame,2,2030-01-05`).map((r) => r.problems.length)).toEqual([0, 1]);
  });
  it('refuses a file that is not the right kind', () => {
    expect(() => readSheet('PK\u0003\u0004')).toThrow('CSV');
    expect(() => readSheet('Name,Amount\nx,1')).toThrow('Next due date');
    expect(() => readSheet('')).toThrow('Name, Amount, Next due date');
  });
  it('names each missing column, what else it can be called, and what the file has', () => {
    expect(() => readSheet('Bill,Cost,When,Paid by\nx,1,2030-01-05,me')).toThrow('This column is missing: "Next due date". Add it to the first row of the spreadsheet. '
      + 'For "Next due date" you can also write Due date, Next due or Due. The first row of your file says: Bill, Cost, When, Paid by.');
    expect(() => readSheet('What,Due\nx,1')).toThrow('These columns are missing: "Name" and "Amount".');
  });
  it('says which columns it does not use, and forgives colons and extra spaces', () => {
    const text = 'Name:, AMOUNT * ,Next  due date,Color,Paid by\nSample,1,2030-01-05,red,me';
    expect(readSheet(text)[0]!.bill).toMatchObject({ name: 'Sample', expectedCents: 100 });
    expect(unusedColumns(text)).toEqual(['Color', 'Paid by']);
  });
  it('ships a template it can read, with only examples in it', () => {
    const template = readFileSync('public/duewright-bills-template.csv', 'utf8');
    expect(() => readSheet(template)).toThrow('no bills');
    const rows = readSheet(template.replaceAll('Example:', 'Sample'));
    expect(rows.map((r) => r.problems)).toEqual([[], [], []]);
    expect(rows.map((r) => r.bill!.everyMonths)).toEqual([1, 6, 1]);
  });
});

it('adds all the bills or none, backs up first, and refuses doubles', async () => {
  const s = testServer();
  await s.setup();
  const gym = billInput({ name: 'Sample gym' });
  let state = await s.ok('POST', '/api/import/bills', { bills: [billInput(), gym] });
  expect(state.bills.map((b) => b.name)).toEqual(['Sample gym', 'Sample power']);
  expect(readdirSync(s.backupFolder).filter((f) => f.startsWith('before-import'))).toHaveLength(1);
  const again = await s.send('POST', '/api/import/bills', { bills: [billInput({ name: 'Sample new' }), billInput({ name: 'SAMPLE POWER' })] });
  expect([again.statusCode, again.json().message]).toEqual([409, '"SAMPLE POWER" is already here. Nothing was added.']);
  expect((await s.send('POST', '/api/import/bills', { bills: [billInput({ name: 'A' }), billInput({ name: 'B', dueDay: 3 })] })).statusCode).toBe(400);
  state = await s.ok('GET', '/api/state');
  expect(state.bills).toHaveLength(2);
  await s.close();
});
