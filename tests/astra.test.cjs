const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readyComposer } = require('./helpers/composer.cjs');

for (const closeOnModel of [true, false]) {
  test('Astra Light minimum to Sol Instant, model closes menu=' + closeOnModel, async () => {
    const page = readyComposer(null, { astra: true, closeOnModel });
    await page.run();
    assert.equal(page.trigger.innerText, 'GPT-6.2 Sol Instant');
    assert.equal(page.sends, 1);
    assert.equal(page.createdPanels, 0);
  });
}
for (const option of ['locked', 'noSol', 'noInstant']) {
  test('never send on Light when ' + option, async () => {
    const page = readyComposer(null, { astra: true, [option]: true });
    await assert.rejects(page.run(), /E23/);
    assert.equal(page.sends, 0);
    if (option !== 'noInstant') assert.match(page.trigger.innerText, /Astra/);
  });
}
