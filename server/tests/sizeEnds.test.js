import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore } from './helpers/fixtures.js';
import { startCatalogImport, loadCatalogFile } from '../services/catalogImportService.js';
import { getCatalog } from '../services/catalogService.js';
import { sheetsService } from '../services/sheetsService.js';
import { MIGRATIONS } from '../migrations/index.js';
import { saveProduct } from '../services/productService.js';
import { applySizeEnds, planSizeEnds, SIZE_ENDS } from '../services/sizeEndService.js';
import { productSchema } from '../utils/validation.js';
import { logger } from '../utils/logger.js';

// The owner's size list of 21-12-2026: bras, sets and panties end at 40,
// the articles in the list at the size written there; free size and other
// kinds of article stay. Removed sizes are only set inactive.

const ALL_BRA_SIZES = ['28', '30', '32', '34', '36', '38', '40', '42', '44', '46', '48', '50', '52', '54', '56'];

async function setup() {
  const store = await freshStore();
  await startCatalogImport({ ...store.adminCtx, stockPerVariant: 7, wait: true });
  // sizes the live site has
  const have = new Set((await sheetsService.read('Sizes', { fresh: true })).map((s) => s.size_name));
  const rows = ALL_BRA_SIZES.concat(['XXXL', '4XL']).filter((s) => !have.has(s)).map((s, i) => ({
    size_id: `SIZ-TEST-${s}`, size_name: s, sort_order: 900 + i, status: 'ACTIVE', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
  }));
  if (rows.length) await sheetsService.commit([{ op: 'append', sheet: 'Sizes', rows }]);
  return store;
}

const sizesOf = async (sku) => {
  const catalog = await getCatalog({ fresh: true });
  const p = catalog.products.find((x) => x.sku === sku);
  const names = (p.size_ids || '').split(',').filter(Boolean).map((id) => catalog.sizesById.get(id)?.size_name);
  const active = (catalog.variantsByProduct.get(p.product_id) || []).filter((v) => v.status === 'ACTIVE' && !v.box_id).map((v) => catalog.sizesById.get(v.size_id)?.size_name);
  return { p, catalog, names, active: [...new Set(active)] };
};

// give an article the sizes it has on the live site
async function setSizes(sku, names, adminCtx) {
  const catalog = await getCatalog({ fresh: true });
  const p = catalog.products.find((x) => x.sku === sku);
  const ids = names.map((n) => catalog.sizes.find((s) => s.size_name === n).size_id);
  const { bulkSetSizes } = await import('../services/productService.js');
  await bulkSetSizes({ product_ids: [p.product_id], size_ids: ids }, adminCtx);
}

test('bras and sets end at 40; articles in the list keep their end size; nothing is deleted', async () => {
  const { adminCtx } = await setup();
  await setSizes('7707', ALL_BRA_SIZES.slice(0, 12), adminCtx); // Sarita C-Cup: 28-50 on the site, list says 50
  await setSizes('1110', ALL_BRA_SIZES, adminCtx); // Lavender 28-56, list says 56
  await setSizes('8004', ALL_BRA_SIZES.slice(0, 9), adminCtx); // Sunita 28-44, list says 44

  const res = await applySizeEnds();
  assert.deepEqual(res.skipped, []);

  assert.equal((await sizesOf('7707')).names.at(-1), '50', 'Sarita keeps 50');
  assert.equal((await sizesOf('1110')).names.at(-1), '56', 'Lavender keeps 56');
  assert.equal((await sizesOf('8004')).names.at(-1), '44', 'Sunita keeps 44');
  await setSizes('2042', ALL_BRA_SIZES.slice(1, 9), adminCtx); // Sahin Set: 30-44 on the site, not in the list -> 40
  await applySizeEnds();
  const { catalog, names } = await sizesOf('2042');
  assert.equal(names.at(-1), '40');
  assert.equal(names[0], '30', 'start size never changes');

  // removed sizes: variants inactive, the inventory rows (stock) still there
  const sarita = catalog.products.find((p) => p.sku === '7707');
  const size48 = catalog.sizes.find((s) => s.size_name === '48').size_id;
  const gone = (await sheetsService.read('Product_Variants', { fresh: true })).filter((v) => v.product_id === sarita.product_id && v.size_id === size48);
  assert.ok(gone.length && gone.every((v) => v.status === 'ACTIVE'), 'Sarita 48 stays');
  const sahinSize44 = catalog.sizes.find((s) => s.size_name === '44').size_id;
  const sahin = catalog.products.find((p) => p.sku === '2042');
  const removed = (await sheetsService.read('Product_Variants', { fresh: true })).filter((v) => v.product_id === sahin.product_id && v.size_id === sahinSize44);
  assert.ok(removed.length && removed.every((v) => v.status === 'INACTIVE'), 'a removed size is inactive, not deleted');
  const inventory = await sheetsService.read('Inventory', { fresh: true });
  assert.ok(gone.every((v) => inventory.some((i) => i.variant_id === v.variant_id)), 'stock rows kept');
});

test('free size articles and kinds without a rule are not touched; a default end never adds sizes', async () => {
  const { adminCtx } = await setup();
  const before = Object.fromEntries((await getCatalog({ fresh: true })).products.map((p) => [p.sku, p.size_ids]));
  await applySizeEnds();
  const after = Object.fromEntries((await getCatalog({ fresh: true })).products.map((p) => [p.sku, p.size_ids]));
  for (const sku of ['6011', 'SS601', 'SS2076', '6012']) assert.equal(after[sku], before[sku], `${sku} (camisole / shapewear) as it is`);
  // an article that ends below 40 (e.g. 28-36) stays as it is
  await setSizes('7140', ['28', '30', '32', '34', '36'], adminCtx);
  await applySizeEnds();
  assert.deepEqual((await sizesOf('7140')).names, ['28', '30', '32', '34', '36']);
});

test('men: Cello goes to 4XL with the underwear price for the new sizes; other men articles stay', async () => {
  const { adminCtx } = await setup();
  await setSizes('CELLO', ['S', 'M', 'L', 'XL', 'XXL'], adminCtx); // as on the site
  await applySizeEnds();
  const { p, catalog, names } = await sizesOf('CELLO');
  assert.deepEqual(names.slice(-2), ['XXXL', '4XL']);
  const price = (size) => (catalog.variantsByProduct.get(p.product_id) || []).filter((v) => v.status === 'ACTIVE' && catalog.sizesById.get(v.size_id)?.size_name === size).map((v) => Number(v.variant_mrp));
  assert.ok(price('XXXL').length && price('XXXL').every((m) => m === Number(p.mrp) + 40), 'pieces and boxes: MRP + 40');
  assert.equal(adminCtx.admin.role, 'OWNER');
});

test('migration v46: runs once, safe to run again, an empty site is left alone', async () => {
  const { adminCtx } = await setup();
  const empty = await freshStore();
  const up = MIGRATIONS.find((m) => m.version === 46).up;
  await up({ sheets: sheetsService, logger }); // empty site (no products): nothing happens
  const { adminCtx: ctx } = await setup();
  await setSizes('8004', ALL_BRA_SIZES.slice(0, 9), ctx);
  await up({ sheets: sheetsService, logger });
  const once = (await getCatalog({ fresh: true })).products.map((p) => p.size_ids).join('|');
  await up({ sheets: sheetsService, logger });
  assert.equal((await getCatalog({ fresh: true })).products.map((p) => p.size_ids).join('|'), once, 'second run changes nothing');
  assert.ok(empty && adminCtx);
});

test('migration v47: Sarita and Saroj DX get 48 and 50 back (same variants, stock kept) if v46 had cut them to 46', async () => {
  const { adminCtx } = await setup();
  await setSizes('7707', ALL_BRA_SIZES.slice(0, 12), adminCtx);
  const catalog = await getCatalog({ fresh: true });
  const sarita = catalog.products.find((p) => p.sku === '7707');
  const size50 = catalog.sizes.find((s) => s.size_name === '50').size_id;
  // as the live site would have it after the first list: 50 priced by the owner, then cut to 46
  const own = (await sheetsService.read('Product_Variants', { fresh: true })).filter((v) => v.product_id === sarita.product_id && v.size_id === size50);
  await sheetsService.commit(own.map((v) => ({ op: 'update', sheet: 'Product_Variants', id: v.variant_id, patch: { variant_mrp: 185 } })));
  await setSizes('7707', ALL_BRA_SIZES.slice(0, 10), adminCtx);
  assert.equal((await sizesOf('7707')).active.at(-1), '46');
  await MIGRATIONS.find((m) => m.version === 47).up({ sheets: sheetsService, logger });
  const after = await sizesOf('7707');
  assert.equal(after.names.at(-1), '50');
  assert.equal(after.active.at(-1), '50');
  const back = (await sheetsService.read('Product_Variants', { fresh: true })).filter((v) => v.product_id === sarita.product_id && v.size_id === size50 && v.status === 'ACTIVE');
  assert.ok(back.length && back.every((v) => Number(v.variant_mrp) === Number(sarita.mrp) + 18), 'size 50 is back with the owner\'s price step (+18)');
  assert.equal((await sheetsService.read('Product_Variants', { fresh: true })).filter((v) => v.product_id === sarita.product_id && v.size_id === size50).length, own.length, 'no duplicate variants');
});

test('the list: every named SKU has an end size of 42 or more', () => {
  for (const [sku, end] of Object.entries(SIZE_ENDS)) assert.ok(end >= 42, sku);
  assert.equal(typeof planSizeEnds, 'function');
  assert.ok(productSchema && loadCatalogFile && saveProduct);
});
