import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePaintingPresentationOptions } from '../lib/artist-presentation.js';

const presentation = {
  default_key: 'unframed',
  self_packing_cost: 450,
  options: [
    { key: 'unframed', delivery_format: 'Canvas Board', price: 15000 },
    { key: 'framed', delivery_format: 'Framed Artwork (Canvas or Paper, Ready to Hang)', price: 22000 },
  ],
};

test('collective artist submission cannot set either presentation price or packing charge', () => {
  const saved = validatePaintingPresentationOptions(presentation, {}, true);
  assert.deepEqual(saved.options.map((option) => option.price), [0, 0]);
  assert.equal(saved.self_packing_cost, 0);
});

test('ordinary artist submission retains its own prices and packing charge', () => {
  const saved = validatePaintingPresentationOptions(presentation);
  assert.deepEqual(saved.options.map((option) => option.price), [15000, 22000]);
  assert.equal(saved.self_packing_cost, 450);
});
