import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore, createColorProduct } from './helpers/fixtures.js';
import { sheetsService } from '../services/sheetsService.js';
import { getCatalog } from '../services/catalogService.js';
import { MIGRATIONS } from '../migrations/index.js';
import { loadCatalogFile } from '../services/catalogImportService.js';

// v42: Kavya KAVYA -> 1129, Noorie 1120 -> 7132 (variants follow, stock and
// IDs stay); Kareena 1128 and Simran 7711 are created.

const logs = [];
const logger = { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) };
const up = () => MIGRATIONS.find((m) => m.version === 42).up({ sheets: sheetsService, logger });

test('Kareena and Simran are in catalog.json with the owner\'s MRP and sizes', async () => {
  const { catalog } = await loadCatalogFile();
  const kareena = catalog.products.find((p) => p.sku === '1128');
  const simran = catalog.products.find((p) => p.sku === '7711');
  assert.equal(kareena.mrp, 249);
  assert.equal(simran.mrp, 235);
  for (const p of [kareena, simran]) assert.deepEqual(p.sizes, ['28', '30', '32', '34', '36', '38', '40', '42', '44']);
});

test('v42: SKUs renamed with their variants; new articles created; run twice = no change', async () => {
  const { adminCtx } = await freshStore();
  await createColorProduct(adminCtx, { sku: 'KAVYA', product_name: 'Kavya' });
  await createColorProduct(adminCtx, { sku: '1120', product_name: 'NOORIE' });
  await createColorProduct(adminCtx, { sku: 'ABC101', product_name: 'Other' });
  const before = await sheetsService.readMany(['Products', 'Product_Variants', 'Inventory'], { fresh: true });
  const kavya = before.Products.find((p) => p.sku === 'KAVYA');
  const stockBefore = before.Inventory.filter((i) => i.product_id === kavya.product_id).map((i) => [i.variant_id, i.stock_qty]);

  await up();
  const after = await sheetsService.readMany(['Products', 'Product_Variants', 'Inventory'], { fresh: true });
  const sku = (id) => after.Products.find((p) => p.product_id === id).sku;
  assert.equal(sku(kavya.product_id), '1129', logs.join(' / '));
  assert.equal(sku(before.Products.find((p) => p.sku === '1120').product_id), '7132');
  assert.ok(after.Products.some((p) => p.sku === 'ABC101'), 'other articles untouched');
  const vars = after.Product_Variants.filter((v) => v.product_id === kavya.product_id);
  assert.ok(vars.length > 0 && vars.every((v) => v.sku.startsWith('1129-')), vars.map((v) => v.sku).join(','));
  assert.deepEqual(after.Inventory.filter((i) => i.product_id === kavya.product_id).map((i) => [i.variant_id, i.stock_qty]), stockBefore, 'stock kept');

  const catalog = await getCatalog({ fresh: true });
  const created = ['1128', '7711'].map((s) => [...catalog.productsById.values()].find((p) => p.sku === s));
  assert.ok(created.every(Boolean), `created (${logs.join(' / ')})`);
  assert.deepEqual(created.map((p) => Number(p.mrp)), [249, 235]);

  const count = (await sheetsService.read('Products', { fresh: true })).length;
  await up();
  assert.equal((await sheetsService.read('Products', { fresh: true })).length, count, 'nothing created twice');
});

test('v42 never renames another article that happens to have the old SKU', async () => {
  const { adminCtx } = await freshStore();
  await createColorProduct(adminCtx, { sku: '1120', product_name: 'Some Other Bra' });
  await up();
  assert.ok((await sheetsService.read('Products', { fresh: true })).some((p) => p.sku === '1120'));
});

test('v43: Joy Sports 7194 -> 7194-JOY-SPORTS, then Coco Sports 7192 -> 7194, Karishma 7193 -> 7195', async () => {
  const { adminCtx } = await freshStore();
  await createColorProduct(adminCtx, { sku: '7194', product_name: 'Joy Sports' });
  await createColorProduct(adminCtx, { sku: '7192', product_name: 'Coco Sports' });
  await createColorProduct(adminCtx, { sku: '7193', product_name: 'Karishma Sports' });
  const before = await sheetsService.readMany(['Products', 'Inventory'], { fresh: true });
  const id = (sku) => before.Products.find((p) => p.sku === sku).product_id;
  const [joy, coco, karishma] = [id('7194'), id('7192'), id('7193')];
  const stock = (data, pid) => data.Inventory.filter((i) => i.product_id === pid).map((i) => [i.variant_id, i.stock_qty]);

  await MIGRATIONS.find((m) => m.version === 43).up({ sheets: sheetsService, logger });
  const after = await sheetsService.readMany(['Products', 'Product_Variants', 'Inventory'], { fresh: true });
  const skuOf = (pid) => after.Products.find((p) => p.product_id === pid).sku;
  assert.deepEqual([skuOf(joy), skuOf(coco), skuOf(karishma)], ['7194-JOY-SPORTS', '7194', '7195'], logs.join(' / '));
  const variants = (pid) => after.Product_Variants.filter((v) => v.product_id === pid).map((v) => v.sku);
  assert.ok(variants(joy).every((s) => s.startsWith('7194-JOY-SPORTS-')));
  assert.ok(variants(coco).every((s) => s.startsWith('7194-') && !s.startsWith('7194-JOY')));
  assert.ok(variants(karishma).every((s) => s.startsWith('7195-')));
  const all = after.Product_Variants.map((v) => v.sku);
  assert.equal(new Set(all).size, all.length, 'every variant SKU unique');
  for (const pid of [joy, coco, karishma]) assert.deepEqual(stock(after, pid), stock(before, pid), 'stock kept');
});

test('v45: Nikki Sports 7193 takes the SKU Karishma gave up; Rs 67.50 for every size; once only', async () => {
  const { adminCtx } = await freshStore();
  await createColorProduct(adminCtx, { sku: '7193', product_name: 'Karishma Sports' });
  const run = (v) => MIGRATIONS.find((m) => m.version === v).up({ sheets: sheetsService, logger });
  await run(43);
  await run(45);
  await run(45);
  const catalog = await getCatalog({ fresh: true });
  const named = (n) => catalog.products.filter((p) => p.product_name === n);
  assert.equal(named('Karishma Sports')[0].sku, '7195');
  assert.equal(named('Nikki Sports').length, 1, logs.join(' / '));
  const [nikki] = named('Nikki Sports');
  assert.deepEqual([nikki.sku, Number(nikki.mrp), nikki.status], ['7193', 67.5, 'ACTIVE']);
  const pcs = catalog.variantsByProduct.get(nikki.product_id).filter((v) => v.color_id);
  assert.deepEqual(pcs.map((v) => catalog.sizesById.get(v.size_id).size_name), ['28', '30', '32', '34', '36']);
  assert.ok(pcs.every((v) => [0, 67.5].includes(Number(v.variant_mrp) || 0)), 'no size-wise increase');
});
