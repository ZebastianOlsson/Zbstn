import test from 'node:test';
import assert from 'node:assert/strict';
import { textValue, multilineValue, fieldText } from '../../js/views/fields.js';

test('textValue trimmar och ger null för tomt', () => {
  assert.equal(textValue('  Exempelbolaget AB \t'), 'Exempelbolaget AB');
  assert.equal(textValue(''), null);
  assert.equal(textValue('   \t '), null);
  assert.equal(textValue(null), null);
  assert.equal(textValue(undefined), null);
  assert.equal(textValue('Kund  AB'), 'Kund  AB'); // mellanrum inne i texten ligger kvar
});

test('multilineValue normaliserar radbrytningar och trimmar varje rad', () => {
  assert.equal(multilineValue(' Exempelgatan 1 \r\n  123 45 Exempelstad  '), 'Exempelgatan 1\n123 45 Exempelstad');
  assert.equal(multilineValue('Exempelgatan 1\r123 45 Exempelstad'), 'Exempelgatan 1\n123 45 Exempelstad');
  assert.equal(multilineValue('\n \r\n Exempelgatan 1\n\n123 45 Exempelstad\n  \n'), 'Exempelgatan 1\n\n123 45 Exempelstad');
  assert.equal(multilineValue('\r\n \n\t'), null);
  assert.equal(multilineValue(''), null);
  assert.equal(multilineValue(null), null);
});

test('fieldText visar null som tomt fält', () => {
  assert.equal(fieldText(null), '');
  assert.equal(fieldText(undefined), '');
  assert.equal(fieldText('Exempelstad'), 'Exempelstad');
});
