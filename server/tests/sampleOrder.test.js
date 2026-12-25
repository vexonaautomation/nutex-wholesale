import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore, createColorProduct, CUSTOMER } from './helpers/fixtures.js';
import { issueCustomerToken, customerFromToken, autoExistingOps } from '../services/existingCustomerService.js';
import {
  createDraftOrder, updateOrderItems, recalculateOrder, previewOrderItemsAdmin, listOrdersAdmin,
} from '../services/orderService.js';
import { buildQuote } from '../services/quoteService.js';
import { getCatalog } from '../services/catalogService.js';
import { updateSettings } from '../services/settingsService.js';
import { sheetsService } from '../services/sheetsService.js';
import { draftOrderSchema } from '../utils/validation.js';

// Sample section: loose pieces for everybody, MRP less 25%, minimum Rs 1000
// after discount. The wholesale rules stay as they are.
const OWNER = '9811122233';
let n = 0;
const idem = () => `sample-order-${Date.now()}-${(n += 1)}`;

async function setup() {
  const store = await freshStore({ existingMinimum: 0 });
  await updateSettings({ minimum_order_value: 5000, admin_order_mobiles: OWNER, pcs_for_existing_customers_only: true }, store.adminCtx);
  const { variant } = await createColorProduct(store.adminCtx); // MRP 500, wholesale 60% off
  const items = (qty) => [{ variant_id: variant('Black', '32').variant_id, qty }];
  const quote = async (qty, opts = {}) => buildQuote({ items: items(qty), catalog: await getCatalog({ fresh: true }), ...opts });
  const place = (qty, { mobile, sample = true, ...extra } = {}) => createDraftOrder(
    draftOrderSchema.parse({
      customer: { ...CUSTOMER, mobile: '9123456789' }, items: items(qty), idempotency_key: idem(), sample, ...extra,
    }),
    mobile ? { customerToken: issueCustomerToken(mobile).token } : {},
  );
  const saved = async (created) => (await sheetsService.read('Orders', { fresh: true })).find((o) => o.order_number === created.order_number);
  return {
    ...store, items, quote, place, saved,
  };
}

test('sample quote: 25% off MRP, minimum 1000 after discount, loose pieces for a new customer', async () => {
  const { quote } = await setup();
  const two = await quote(2, { sample: true });
  assert.equal(two.has_issues, false, 'a new customer may buy pieces');
  assert.equal(two.final_payable, 750);
  assert.equal(two.minimum_order_value, 1000);
  assert.equal(two.can_checkout, false);
  assert.equal(two.packing_choice, false);
  const three = await quote(3, { sample: true });
  assert.equal(three.final_payable, 1125);
  assert.equal(three.can_checkout, true);
});

test('wholesale is unchanged: same discount and minimum as before', async () => {
  const { quote } = await setup();
  const q = await quote(3, { customer: { existing: true, minimum_order_value: 0 } });
  assert.equal(q.sample, false);
  assert.equal(q.final_payable, 600, '60% off');
  assert.equal(q.minimum_order_value, 0);
  const fresh = await quote(3);
  assert.equal(fresh.minimum_order_value, 5000);
  assert.equal(fresh.lines[0].issue.code, 'PCS_EXISTING_ONLY');
});

test('existing customers get the same sample rules; the owner has no minimum', async () => {
  const { quote } = await setup();
  const existing = await quote(2, { sample: true, customer: { existing: true, minimum_order_value: 0 } });
  assert.equal(existing.final_payable, 750);
  assert.equal(existing.can_checkout, false, 'minimum 1000 also for existing customers');
  const catalog = await getCatalog({ fresh: true });
  const owner = await quote(1, { sample: true, noDiscount: true, customer: customerFromToken(catalog, issueCustomerToken(OWNER).token) });
  assert.equal(owner.final_payable, 375, 'sample discount without any tickbox');
  assert.equal(owner.discount_choice, false);
  assert.equal(owner.can_checkout, true);
});

test('settings change the sample discount and minimum; OFF closes sample orders', async () => {
  const { quote, place, adminCtx } = await setup();
  await updateSettings({ sample_discount_percent: 10, sample_minimum_order_value: 400 }, adminCtx);
  const q = await quote(1, { sample: true });
  assert.equal(q.final_payable, 450);
  assert.equal(q.can_checkout, true);
  await assert.rejects(updateSettings({ sample_discount_percent: 100 }, adminCtx));
  await updateSettings({ sample_enabled: false }, adminCtx);
  await assert.rejects(place(1), /closed/);
});

test('sample order: marked, minimum enforced, rules kept on every edit, no existing customer made', async () => {
  const {
    place, saved, items, adminCtx,
  } = await setup();
  await assert.rejects(place(2), (e) => e.code === 'MIN_ORDER_NOT_MET');
  const created = await place(3, { less_packing: true });
  const order = await saved(created);
  assert.equal(order.sample_order, true);
  assert.equal((await listOrdersAdmin({ section: 'sample' })).total, 1);
  assert.equal((await listOrdersAdmin({ section: 'wholesale' })).total, 0);
  assert.equal((await listOrdersAdmin({})).total, 1);
  assert.equal(order.final_payable, 1125);
  assert.equal(order.less_packing, false);
  assert.equal(order.minimum_order_value_snapshot, 1000);

  const re = await recalculateOrder(created.order_number, created.access_token, { items: items(4) });
  assert.equal(re.quote.final_payable, 1500);
  await assert.rejects(updateOrderItems(created.order_number, created.access_token, { items: items(1) }), (e) => e.code === 'MIN_ORDER_NOT_MET');
  const edited = await updateOrderItems(created.order_number, created.access_token, { items: items(4) });
  assert.equal(edited.totals.final_payable, 1500);
  assert.equal(edited.sample, true);
  const admin = await previewOrderItemsAdmin(order.order_id, { items: items(5) }, adminCtx);
  assert.equal(admin.quote.final_payable, 1875);
  assert.equal(admin.quote.minimum_order_value, 1000);

  assert.deepEqual(autoExistingOps({ order }), [], 'samples do not make an existing customer');
  assert.ok(autoExistingOps({ order: { ...order, sample_order: false } }).length > 0);
});

test('boxes cannot go into a sample order; box-only articles are not listed', async () => {
  const { quote } = await setup();
  const catalog = await getCatalog({ fresh: true });
  const { queryProducts } = await import('../services/catalogService.js');
  assert.equal(queryProducts(catalog, { sell: 'pcs' }).total, 1);
  const real = catalog.products[0];
  const boxOnly = { ...catalog, products: [{ ...real, sell_mode: 'BOX' }], productsById: new Map([[real.product_id, { ...real, sell_mode: 'BOX' }]]) };
  assert.equal(queryProducts(boxOnly, { sell: 'pcs' }).total, 0);
  const q = await quote(1, { sample: true });
  const v = catalog.variantsById.get(q.lines[0].variant_id);
  const boxed = { ...catalog, variantsById: new Map(catalog.variantsById).set(v.variant_id, { ...v, inventory_mode: 'BOX_WISE', units_per_box: 6 }) };
  assert.equal(buildQuote({ items: [{ variant_id: v.variant_id, qty: 1 }], catalog: boxed, sample: true }).lines[0].issue.code, 'SAMPLE_PCS_ONLY');
});
