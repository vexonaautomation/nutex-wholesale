import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore, createColorProduct } from './helpers/fixtures.js';
import { sheetsService } from '../services/sheetsService.js';
import { MIGRATIONS, PHOTOS_2026_11_27 } from '../migrations/index.js';
import { readCatalogImage } from '../services/catalogImportService.js';

// v40: Ford Panty gets its first photo; Rupali, Sunita, Madhu and KC Bra keep
// theirs (and their MRPs). v41 undoes the photo change where an earlier v40
// already switched their photo.

const logs = [];
const logger = { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) };
const mainPhotos = async (productId) => (await sheetsService.read('Product_Images', { fresh: true }))
  .filter((i) => i.product_id === productId && i.image_type === 'MAIN');
const active = (list) => list.filter((i) => i.status !== 'INACTIVE');

async function setup() {
  const { adminCtx } = await freshStore();
  await createColorProduct(adminCtx, { sku: '8006' });
  await createColorProduct(adminCtx, { sku: 'FORD1' });
  const products = await sheetsService.read('Products', { fresh: true });
  const madhu = products.find((p) => p.sku === '8006');
  const ford = products.find((p) => p.sku === 'FORD1');
  // Madhu's photo from before (the fixture's own main photo)
  const old = active(await mainPhotos(madhu.product_id)).map((i) => i.image_id);
  assert.equal(old.length, 1);
  return { madhu, ford, old };
}

test('the Ford Panty photo is in catalog-import; only Ford Panty is in v40', async () => {
  assert.deepEqual(Object.keys(PHOTOS_2026_11_27), ['FORD1']);
  const img = await readCatalogImage(PHOTOS_2026_11_27.FORD1);
  assert.ok(img.buffer.length > 50000);
  assert.equal(img.mimeType, 'image/jpeg');
});

test('v40: Ford Panty gets a photo, Madhu keeps hers', async () => {
  const { madhu, ford, old } = await setup();
  await MIGRATIONS.find((m) => m.version === 40).up({ sheets: sheetsService, logger });
  assert.equal(active(await mainPhotos(ford.product_id)).length, 1, logs.join(' / '));
  assert.deepEqual(active(await mainPhotos(madhu.product_id)).map((i) => i.image_id), old);
});

test('v41: where the first v40 already switched the photo, the old one comes back', async () => {
  const { madhu, old } = await setup();
  // what the first v40 did: old photo off, new photo on, same moment
  const at = '2026-12-18T09:00:00.000Z';
  await sheetsService.commit([
    ...old.map((id) => ({ op: 'update', sheet: 'Product_Images', id, patch: { status: 'INACTIVE', updated_at: at } })),
    {
      op: 'append',
      sheet: 'Product_Images',
      rows: [{
        image_id: 'IMG-NEW-MADHU', product_id: madhu.product_id, drive_file_id: 'new-madhu-file', file_url: '', image_type: 'MAIN',
        alt_text: 'Madhu', sort_order: 1, status: 'ACTIVE', created_at: at, updated_at: at,
      }],
    },
  ]);
  await MIGRATIONS.find((m) => m.version === 41).up({ sheets: sheetsService, logger });
  assert.deepEqual(active(await mainPhotos(madhu.product_id)).map((i) => i.image_id), old);

  // nothing to undo: nothing changes
  await MIGRATIONS.find((m) => m.version === 41).up({ sheets: sheetsService, logger });
  assert.deepEqual(active(await mainPhotos(madhu.product_id)).map((i) => i.image_id), old);
});
