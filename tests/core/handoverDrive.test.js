import test from 'node:test';
import assert from 'node:assert/strict';
import { saveHandover, HandoverError } from '../../js/handoverDrive.js';
import { buildHandover, customPeriod } from '../../js/core/handover.js';
import { GoogleError } from '../../js/google.js';

const PDF = new Uint8Array([37, 80, 68, 70]);
const inv = (id) => ({
  id, number: id, status: 'issued', invoice_date: '2026-11-30', due_date: '2026-12-30', paid_date: null, customer_name: 'Kund AB',
  period_from: '2026-11-01', period_to: '2026-11-30', amount_ex_vat_ore: 100000, vat_ore: 25000, rounding_ore: 0, total_ore: 125000,
  is_credit_note: false, credits_number: null, pdf_path: `u/faktura-${id}.pdf`,
});
const handover = buildHandover({
  invoices: [inv(1), inv(2)], rows: [], unmatchedReceipts: [], period: customPeriod('2026-11-01', '2026-11-30'), today: '2026-12-07',
});

function setup({ failFile = null, failFolder = null, failPdf = false } = {}) {
  const calls = [];
  const google = {
    async createFolder(parent, name) {
      if (failFolder === name || failFolder === 'alla') throw new GoogleError('folder_missing');
      calls.push(['mapp', parent, name]);
      return { id: name === 'Fakturor' ? 'sub' : 'top' };
    },
    async createFile(folder, file) {
      if (file.name === failFile) throw new GoogleError('expired');
      calls.push(['fil', folder, file.name]);
      return { id: file.name };
    },
  };
  const api = {
    async select(table, query) { return table === 'invoice_list' ? [inv(Number(/id=eq\.(\d+)/.exec(query)[1]))] : [{}]; },
    async selectAll() { return []; },
    async signedUrl(_, path) { return `https://example.test/${path}`; },
  };
  const deps = {
    render: async () => PDF, renderSummary: async () => PDF, now: () => new Date(2026, 11, 7, 11, 0),
    fetch: async () => (failPdf ? { ok: false, status: 500 } : { ok: true, arrayBuffer: async () => PDF.buffer }),
  };
  const progress = [];
  const run = () => saveHandover(api, google, { parentId: 'parent', handover, company: {}, onProgress: (n, of) => progress.push([n, of]) }, deps);
  return { calls, run, progress };
}

test('saveHandover: en ny mapp med sammanfattning, listor och fakturornas PDF:er', async () => {
  const { calls, run, progress } = setup();
  assert.deepEqual(await run(), { folderId: 'top', name: 'Underlag 2026-11-01 – 2026-11-30 (skapat 2026-12-07 11.00)', files: 6 });
  assert.deepEqual(calls, [
    ['mapp', 'parent', 'Underlag 2026-11-01 – 2026-11-30 (skapat 2026-12-07 11.00)'],
    ['fil', 'top', 'Sammanfattning.pdf'], ['fil', 'top', 'Fakturor.csv'], ['fil', 'top', 'Kostnader.csv'], ['fil', 'top', 'Moms.csv'],
    ['mapp', 'top', 'Fakturor'], ['fil', 'sub', 'Faktura-1.pdf'], ['fil', 'sub', 'Faktura-2.pdf'],
  ]);
  assert.deepEqual(progress.at(-1), [6, 6]);
});

test('saveHandover: ingenting skapas i Drive när en faktura inte går att hämta', async () => {
  const { calls, run } = setup({ failPdf: true });
  await assert.rejects(run(), /Faktura 1 kunde inte hämtas/);
  assert.deepEqual(calls, []);
});

test('saveHandover: ett avbrott halvvägs pekar ut mappen som inte är komplett', async () => {
  const { run } = setup({ failFile: 'Moms.csv' });
  await assert.rejects(run(), (err) => {
    assert.ok(err instanceof HandoverError);
    assert.equal(err.folderId, 'top');
    assert.equal(err.message, 'Underlaget blev inte komplett: 3 av 6 filer sparades. Anslut Drive igen.');
    assert.equal(err.cause.code, 'expired');
    return true;
  });
});

test('saveHandover: en mapp som inte går att skriva i ger ett fel utan mapp', async () => {
  const { run } = setup({ failFolder: 'alla' });
  await assert.rejects(run(), (err) => {
    assert.equal(err.folderId, null);
    assert.equal(err.message, 'Mappen hittades inte i Drive. Välj en annan mapp.');
    return true;
  });
});
