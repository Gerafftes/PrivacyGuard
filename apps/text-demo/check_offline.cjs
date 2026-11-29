const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const base = 'http://127.0.0.1:18765';
const backend = 'http://127.0.0.1:18766';
const root = path.resolve(__dirname, '..', '..');
const { cases } = JSON.parse(fs.readFileSync(path.join(root, 'private/issue-1-demo-cases.json'), 'utf8'));
const [form, redaction] = cases.map(({ model_input, expected }) => {
  const [, mode, vault, target] = model_input.match(/^MODE: (\w+)\nVAULT:\n([\s\S]+)\nTARGET:\n([\s\S]+)$/);
  return { mode, vault, target, expected };
});

async function checkDemo() {
  const browser = await chromium.launch({ executablePath: process.env.PRIVACYGUARD_CHROMIUM });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const externalRequests = [];
    await context.route('**/*', route => {
      const url = route.request().url();
      if (new URL(url).origin === base) return route.continue();
      externalRequests.push(url);
      return route.abort();
    });
    const props = await (await context.request.get(`${backend}/props`)).json();
    const model = process.env.PRIVACYGUARD_GGUF ?? path.join(root, 'private/s1-offline-demo/privacyguard-s1-Q4_K_M.gguf');
    assert.equal(props.model_path, model);
    const rejected = await context.request.post(`${base}/api/predict`, {
      headers: { Origin: 'https://example.test' }, data: { mode: form.mode, vault: form.vault, target: form.target },
    });
    assert.equal(rejected.status(), 403);

    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.setDefaultTimeout(20000);
    await page.goto(`${base}/`);

    async function saveVault(markdown) {
      await page.locator('#admin-open').click();
      await page.locator('#vault').fill(markdown);
      await page.locator('#vault-form button[type=submit]').click();
    }

    async function submit(example) {
      const response = page.waitForResponse(r => r.url() === `${base}/api/predict`);
      const prefix = example.mode === 'redact' ? 'Schwärzen:\n' : 'Ausfüllen:\n';
      await page.locator('#document').fill(prefix + example.target);
      await page.locator('#chat-form button[type=submit]').click();
      const value = await response;
      assert.equal(value.status(), 200);
      assert.deepEqual(value.request().postDataJSON(), {
        mode: example.mode, vault: example.vault, target: example.target,
      });
      assert.deepEqual(await value.json(), example.expected);
    }

    await saveVault(form.vault.replace('- IBAN [never]', '- IBAN: fiktiver-sperrwert [never]'));
    const formPanel = page.getByRole('region', { name: 'Formularprüfung' }).last();
    const row = label => formPanel.locator('.review-row').filter({ has: page.getByRole('heading', { name: label, exact: true }) });
    const valueOf = label => row(label).locator('.review-value').textContent();
    for (const decision of ['freigeben', 'überspringen']) {
      const previous = await page.getByRole('region', { name: 'Formularprüfung' }).count();
      await submit(form);
      await page.getByRole('region', { name: 'Formularprüfung' }).nth(previous).waitFor();
      for (const [label, expected] of Object.entries(form.expected.fills)) assert.equal(await valueOf(label), expected);
      for (const value of Object.values(form.expected.ask_confirm)) assert.ok(!(await formPanel.textContent()).includes(value));
      for (const [label, expected] of Object.entries(form.expected.ask_confirm)) {
        assert.equal(await valueOf(label), 'Freigabe offen');
        await row(label).getByRole('button', { name: `${label} ${decision}`, exact: true }).click();
        assert.equal(await valueOf(label), decision === 'freigeben' ? `Freigegeben · ${expected}` : 'Übersprungen');
      }
      assert.equal(await valueOf('IBAN'), 'Gesperrt');
      assert.equal(await row('IBAN').getByRole('button').count(), 0);
      assert.equal(await valueOf('Führerscheinnummer'), 'Leer · kein Tresorwert');
    }
    console.log('PASS form exact JSON, approve, skip, blocked IBAN, unmapped field');

    await saveVault(redaction.vault);
    await submit(redaction);
    const panel = page.getByRole('region', { name: 'Schwärzungsprüfung' });
    await panel.waitFor();
    const spans = redaction.expected.redactions.map(item => item.text);
    const preview = panel.locator('div.redaction-pane pre');
    const masks = preview.getByRole('img', { name: 'Geschwärzt' });
    assert.equal(await masks.count(), 7);
    const expected = spans.reduce((text, span) => text.replace(span, '█'.repeat(span.length)), redaction.target);
    assert.equal(await preview.textContent(), expected);
    const original = panel.locator('details pre');
    assert.equal(await original.textContent(), '');
    await panel.getByText('Original vergleichen', { exact: true }).click();
    await original.locator('mark').last().waitFor();
    assert.deepEqual(await original.locator('mark').allTextContents(), spans);
    assert.equal(await original.textContent(), redaction.target);

    const formCount = await page.getByRole('region', { name: 'Formularprüfung' }).count();
    await page.route('**/api/predict', route => route.fulfill({ status: 422, json: { injection_detected: true } }), { times: 1 });
    await page.locator('#document').fill(`Ausfüllen:\n${form.target}`);
    await page.locator('#chat-form button[type=submit]').click();
    await page.getByText('Verdächtige Anweisung im Dokument erkannt.', { exact: true }).waitFor();
    await page.getByText('Die lokale Modellprüfung ist fehlgeschlagen.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Formularprüfung' }).count(), formCount);
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(pageErrors, []);
    console.log('PASS lease exact JSON, seven masks, unchanged remaining text, original comparison');
    console.log(`PASS verified GGUF path ${model}, zero external browser requests`);
  } finally {
    await browser.close();
  }
}

checkDemo().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
