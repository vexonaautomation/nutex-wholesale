import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore, masters } from './helpers/fixtures.js';
import {
  loadCatalogFile, planImport, startCatalogImport, catalogSummary,
} from '../services/catalogImportService.js';
import { saveProduct, getProductAdmin } from '../services/productService.js';
import { getCatalog, serializeProduct } from '../services/catalogService.js';
import { buildQuote } from '../services/quoteService.js';
import { getSettings } from '../services/settingsService.js';
import { sheetsService } from '../services/sheetsService.js';
import { productSchema } from '../utils/validation.js';
import { MIGRATIONS, CATALOGUE_2026_11, NEW_ITEMS_2026_12_18 } from '../migrations/index.js';
import { logger } from '../utils/logger.js';

// main catalogue (150) + the 8 new articles of the ONLINE COLLECTION pdf
// + the 5 new articles of the catalogues of 10-11-2026
// + the 3 new items of the owner's list of 18-12-2026 (no photo yet)
const TOTAL = 166;
const WITH_PHOTO = 163; // the 3 new items of 18-12-2026 have no photo yet
const NEW_SKUS = ['1019', '7140', '1020', '2024', '1021', '1110-CLARA-SET', '7109V', '7109'];
const NOV_SKUS = CATALOGUE_2026_11.new_skus;

test('catalog.json is valid: one product per catalogue page, unique SKUs, known colours', async () => {
  const { catalog } = await loadCatalogFile();
  const s = catalogSummary(catalog);
  assert.equal(s.products, TOTAL);
  const pages = catalog.products.map((p) => `${p.source}:${p.page}`);
  assert.equal(new Set(pages).size, pages.length, 'each catalogue page is its own product');
  const images = catalog.products.map((p) => p.image).filter(Boolean);
  assert.equal(new Set(images).size, images.length, 'each product has its own image');
  assert.ok(catalog.products.every((p) => p.image || p.source === 'NEW ITEMS 18-12-2026'), 'only the new items list has no photo');
  const colorNames = new Set(catalog.colors.map((c) => c.name));
  for (const p of catalog.products) {
    assert.ok(p.colors.length >= 1, `${p.name} has colours`);
    for (const c of p.colors) assert.ok(colorNames.has(c), `${p.name}: colour ${c} defined`);
  }
  assert.ok(catalog.products.some((p) => p.sku === '1010-AAKRITI-SET') && catalog.products.some((p) => p.sku === '1010-CLARA-PANTY'), 'duplicate style numbers made unique');

  // ONLINE COLLECTION: only new articles, sets / bras 28-44, stock 100 for 28-40
  const online = catalog.products.filter((p) => p.source === 'ONLINE COLLECTION');
  assert.deepEqual(online.map((p) => p.sku), NEW_SKUS);
  const oldNames = new Set(catalog.products.filter((p) => !p.source).map((p) => p.name.toLowerCase()));
  assert.ok(online.every((p) => !oldNames.has(p.name.toLowerCase())), 'no article added twice');
  assert.equal(catalog.products.find((p) => p.sku === '1110').name, 'Lavender', 'style no. 1110 stays the Lavender bra');
  for (const p of online) {
    assert.deepEqual(p.sizes, ['28', '30', '32', '34', '36', '38', '40', '42', '44'], p.name);
    assert.deepEqual(p.size_stock, { 28: 100, 30: 100, 32: 100, 34: 100, 36: 100, 38: 100, 40: 100, 42: 0, 44: 0 }, p.name);
  }
});

test('catalogue import: creates everything once, re-run is additive and never overwrites', async () => {
  const { adminCtx } = await freshStore();
  const { catalog } = await loadCatalogFile();
  const before = await sheetsService.readMany(['Categories', 'Sizes', 'Colors', 'Products', 'Product_Images'], { fresh: true });
  const plan = planImport(catalog, before);
  assert.equal(plan.products_to_create, TOTAL);
  assert.ok(plan.categories_to_create.includes('T-Shirt Bra') === false, 'initial master data already has T-Shirt Bra');

  const job = await startCatalogImport({ ...adminCtx, stockPerVariant: 7, wait: true });
  assert.equal(job.status, 'done');
  assert.equal(job.created, TOTAL);
  assert.deepEqual(job.errors, []);

  const data = await sheetsService.readMany(['Products', 'Product_Variants', 'Inventory', 'Product_Images', 'Categories', 'Sizes'], { fresh: true });
  assert.equal(data.Products.length, TOTAL);
  // pieces + one box per size for the articles that carry their own box
  const boxes = catalog.products.filter((p) => p.units_per_box).reduce((s, p) => s + p.sizes.length, 0);
  assert.equal(data.Product_Variants.length, catalogSummary(catalog).variants + boxes);
  // starting stock: 7 (import screen) - the new articles have their own per size
  const skuOf = new Map(data.Products.map((p) => [p.product_id, p.sku]));
  const sizeOf = new Map(data.Sizes.map((s) => [s.size_id, s.size_name]));
  const variantSize = new Map(data.Product_Variants.map((v) => [v.variant_id, sizeOf.get(v.size_id)]));
  const boxVariants = new Set(data.Product_Variants.filter((v) => v.box_id).map((v) => v.variant_id));
  for (const i of data.Inventory) {
    const own = [...NEW_SKUS, ...NOV_SKUS, ...NEW_ITEMS_2026_12_18.new_skus, '7193'].includes(skuOf.get(i.product_id));
    // a box holds no stock of its own: it is packed from the pieces
    const expected = boxVariants.has(i.variant_id) ? 0 : own ? (Number(variantSize.get(i.variant_id)) <= 40 ? 100 : 0) : 7;
    assert.equal(i.stock_qty, expected, `${skuOf.get(i.product_id)} size ${variantSize.get(i.variant_id)}`);
    assert.equal(i.available_qty, expected);
  }
  assert.ok(['28', '44'].every((s) => data.Sizes.some((x) => x.size_name === s)), 'sizes 28 and 44 exist');
  const kiki = data.Products.find((p) => p.sku === '7109V');
  assert.equal(kiki.size_ids.split(',').length, 9);
  assert.equal(kiki.color_ids.split(',').length, 6);
  assert.equal(data.Product_Images.length, WITH_PHOTO, 'one image per product');
  assert.equal(new Set(data.Product_Images.map((i) => i.drive_file_id)).size, WITH_PHOTO);
  assert.ok(data.Categories.filter((c) => c.image_file_id).length >= 10, 'category covers attached');
  const settings = await getSettings({ fresh: true });
  assert.ok(settings.company_logo_file_id && settings.size_chart_file_id, 'logo and size chart set');

  // colours from the catalogue page are the product's colours
  const m = await masters();
  const sahin = data.Products.find((p) => p.sku === '2042');
  const sahinColors = sahin.color_ids.split(',').map((id) => m.data.Colors.find((c) => c.color_id === id).color_name);
  assert.deepEqual(sahinColors, ['Olive Green', 'Orange', 'Lavender']);

  // size-wise MRP is priced per size
  const catalogView = await getCatalog({ fresh: true });
  const bloomer = data.Products.find((p) => p.sku === 'BLOOMER');
  const pub = serializeProduct(catalogView, bloomer, { detail: true });
  assert.equal(pub.mrp_min, 62);
  assert.equal(pub.mrp_max, 86);
  const big = pub.variants.find((v) => v.size_name === '95-100');
  const small = pub.variants.find((v) => v.size_name === '45-55');
  assert.equal(big.unit_mrp, 86);
  assert.equal(small.unit_mrp, 62);
  const q = buildQuote({ items: [{ variant_id: big.variant_id, qty: 2 }], catalog: catalogView });
  assert.equal(q.lines[0].unit_mrp, 86);
  assert.equal(q.gross_mrp_subtotal, 172);

  // admin edits a product, then the import runs again: nothing is overwritten
  const edited = await getProductAdmin(sahin.product_id);
  await saveProduct(productSchema.parse({
    ...edited.product, mrp: 999, stock: [], boxes: [], images: edited.images.map((i) => ({ image_id: i.image_id, drive_file_id: i.drive_file_id, image_type: i.image_type })),
    size_mrps: [],
  }), { ...adminCtx, productId: sahin.product_id });
  const again = await startCatalogImport({ ...adminCtx, stockPerVariant: 50, wait: true });
  assert.equal(again.created, 0);
  assert.equal(again.skipped, TOTAL);
  const after = await sheetsService.readMany(['Products', 'Product_Variants', 'Inventory', 'Product_Images', 'Categories', 'Colors', 'Sizes'], { fresh: true });
  assert.equal(after.Products.length, TOTAL);
  assert.equal(after.Products.find((p) => p.sku === '2042').mrp, 999, 'admin price kept');
  assert.equal(after.Product_Variants.length, data.Product_Variants.length);
  assert.deepEqual(after.Inventory.map((i) => i.stock_qty), data.Inventory.map((i) => i.stock_qty), 'existing stock untouched');
  assert.equal(after.Product_Images.length, WITH_PHOTO);
  assert.equal(after.Categories.length, data.Categories.length);
});

test('size-wise MRP in the product wizard: saved per variant, blank = product MRP', async () => {
  const { adminCtx } = await freshStore();
  const m = await masters();
  const saved = await saveProduct(productSchema.parse({
    sku: 'TRUNK1', product_name: 'Test Trunk', category_id: m.cat('men-collection').category_id, mrp: 120,
    inventory_mode: 'COLOR_WISE', size_ids: [m.size('36').size_id, m.size('38').size_id], color_ids: [m.color('Black').color_id],
    size_mrps: [{ size_id: m.size('38').size_id, mrp: 140 }, { size_id: m.size('36').size_id, mrp: 120 }],
    stock: [], status: 'ACTIVE',
  }), adminCtx);
  const v36 = saved.variants.find((v) => v.size_id === m.size('36').size_id);
  const v38 = saved.variants.find((v) => v.size_id === m.size('38').size_id);
  assert.equal(v36.variant_mrp, null, 'same as product MRP is not stored');
  assert.equal(v38.variant_mrp, 140);
  assert.equal(v38.unit_mrp, 140);
  assert.deepEqual(saved.product.size_mrps, [{ size_id: m.size('38').size_id, mrp: 140 }]);
  // the admin "get" shape round-trips through the save schema
  assert.deepEqual(productSchema.parse({ ...saved.product, stock: [], boxes: [], images: [] }).size_mrps, [{ size_id: m.size('38').size_id, mrp: 140 }]);
});

test('migration v32 (catalogue 10-11-2026): adds the 5 missing articles, Valentine Set online, new MRPs once', async () => {
  const { adminCtx } = await freshStore();
  const { catalog } = await loadCatalogFile();
  // the site as it is today: everything but the 5 new articles, and a Valentine Set not online
  await startCatalogImport({ ...adminCtx, stockPerVariant: 7, wait: true, skus: catalog.products.map((p) => p.sku).filter((s) => !NOV_SKUS.includes(s)) });
  const madhu = (await sheetsService.read('Products', { fresh: true })).find((p) => p.sku === '8006');
  const big = (await sheetsService.read('Sizes', { fresh: true })).find((s) => s.size_name === '40');
  const vars = (await sheetsService.read('Product_Variants', { fresh: true })).filter((v) => v.product_id === madhu.product_id);
  await sheetsService.commit([
    { op: 'update', sheet: 'Products', id: madhu.product_id, patch: { mrp: 110 } },
    ...vars.filter((v) => v.size_id === big.size_id).map((v) => ({ op: 'update', sheet: 'Product_Variants', id: v.variant_id, patch: { variant_mrp: 116 } })),
    { op: 'append', sheet: 'Products', rows: [{ product_id: 'PRD-VALENTINE', sku: '7110V', product_name: 'Valentine set', collections: '', status: 'ACTIVE', mrp: 325 }] },
  ]);

  const up = MIGRATIONS.find((m) => m.version === 32).up;
  await up({ sheets: sheetsService, logger });
  await up({ sheets: sheetsService, logger });

  const data = await sheetsService.readMany(['Products', 'Product_Variants', 'Product_Images', 'Inventory', 'Sizes'], { fresh: true });
  const bySku = new Map(data.Products.map((p) => [p.sku, p]));
  for (const sku of NOV_SKUS) {
    const p = bySku.get(sku);
    assert.ok(p, `${sku} created`);
    assert.equal(p.status, 'ACTIVE');
    assert.ok(data.Product_Images.some((i) => i.product_id === p.product_id), `${sku} has its image`);
    assert.equal(p.sell_mode, 'BOTH');
  }
  assert.equal(data.Products.filter((p) => p.sku === '8029').length, 1, 'run twice: created once');
  assert.deepEqual(['8029', '9013'].map((s) => bySku.get(s).collections), ['online', 'online']);
  assert.equal(bySku.get('1130').units_per_box, 6);
  assert.equal(bySku.get('7630').units_per_box, 12);
  const size = new Map(data.Sizes.map((s) => [s.size_id, s.size_name]));
  const kajra42 = data.Product_Variants.find((v) => v.product_id === bySku.get('1130').product_id && size.get(v.size_id) === '42' && !v.box_id);
  assert.equal(kajra42.variant_mrp, 305, 'bras 42-44: +6');
  const honey40 = data.Product_Variants.find((v) => v.product_id === bySku.get('7630').product_id && size.get(v.size_id) === '40' && !v.box_id);
  assert.equal(honey40.variant_mrp, 121, 'panties 40: +12');

  assert.equal(bySku.get('7110V').collections, 'online');
  assert.equal(bySku.get('8006').mrp, 124, 'Madhu: new MRP, once (not 138 after the second run)');
  const madhu40 = data.Product_Variants.filter((v) => v.product_id === madhu.product_id && v.size_id === big.size_id);
  assert.ok(madhu40.length && madhu40.every((v) => v.variant_mrp === 130), 'size extra moves with the MRP');
  assert.equal(bySku.get('8004').mrp, 109);
  assert.equal(bySku.get('5144').mrp, 109);
});
