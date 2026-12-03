import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from './harness.js';

// busy körs i webbläsaren, mot riktiga knappar.
async function runInPage(t, fn) {
  const app = await openApp({ session: false });
  t.after(app.close);
  await app.page.getByRole('button', { name: 'Logga in' }).waitFor();
  return app.page.evaluate(fn);
}

test('busy: två samtidiga anrop kör funktionen en gång och får samma resultat', async (t) => {
  const result = await runInPage(t, async () => {
    const { busy } = await import('/js/ui.js');
    const button = document.createElement('button');
    button.textContent = 'Spara';
    let runs = 0;
    let release;
    const save = () => { runs += 1; return new Promise((resolve) => { release = resolve; }); };
    const first = busy(button, save);
    const second = busy(button, save);
    const during = { text: button.textContent, disabled: button.disabled };
    release({ id: 7 });
    const results = await Promise.all([first, second]);
    return { runs, results, during, after: { text: button.textContent, disabled: button.disabled } };
  });
  assert.equal(result.runs, 1);
  assert.deepEqual(result.results, [{ id: 7 }, { id: 7 }]);
  assert.deepEqual(result.during, { text: 'Sparar…', disabled: true });
  assert.deepEqual(result.after, { text: 'Spara', disabled: false });
});

test('busy: när funktionen kastar kastar båda anropen och knappen återställs', async (t) => {
  const result = await runInPage(t, async () => {
    const { busy } = await import('/js/ui.js');
    const button = document.createElement('button');
    button.textContent = 'Spara';
    let runs = 0;
    const save = async () => { runs += 1; await new Promise((r) => setTimeout(r, 10)); throw new Error('nej'); };
    const outcomes = await Promise.allSettled([busy(button, save), busy(button, save)]);
    const sync = await busy(button, () => { throw new Error('direkt'); }).catch((e) => e.message);
    const again = await busy(button, async () => 'igen');
    return {
      runs, reasons: outcomes.map((o) => o.status === 'rejected' && o.reason.message),
      text: button.textContent, disabled: button.disabled, again, sync,
    };
  });
  assert.equal(result.runs, 1);
  assert.deepEqual(result.reasons, ['nej', 'nej']);
  assert.equal(result.text, 'Spara');
  assert.equal(result.disabled, false);
  assert.equal(result.sync, 'direkt');
  assert.equal(result.again, 'igen');
});
