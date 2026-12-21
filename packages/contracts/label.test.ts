import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLabel, sampleLines } from './index.ts';

test('label parser preserves barcode, excludes sender and leaves absent fields blank', () => {
  const label = parseLabel(sampleLines, 'SCAN-15');
  assert.equal(label.tracking, 'SCAN-15');
  assert.equal(label.city, 'Curitiba');
  assert.equal(label.postalCode, '80000-000');
  assert.equal(label.extra, '');
  assert.equal(parseLabel(['Remetente:', 'Logradouro: Rua errada']).street, '');
});
