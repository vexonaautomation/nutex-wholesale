import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore, createColorProduct, CUSTOMER } from './helpers/fixtures.js';
import { issueCustomerToken } from '../services/existingCustomerService.js';
import { createDraftOrder, getOrderAdmin, listOrdersAdmin } from '../services/orderService.js';
import { newOrderMessage } from '../services/orderAlertService.js';
import { updateSettings } from '../services/settingsService.js';
import { sheetsService } from '../services/sheetsService.js';
import { MIGRATIONS } from '../migrations/index.js';
import { draftOrderSchema } from '../utils/validation.js';

// An order the team makes with an admin number: Existing / New comes from the
// customer's own number, while the order keeps the existing-customer rules.

const ADMIN = '9811122233';
const FIRST_TIME = '9123456789';
const OLD_PARTY = '9822200000';
const logger = { info() {}, warn() {}, error() {} };
let n = 0;

async function setup() {
  const store = await freshStore();
  await updateSettings({ admin_order_mobiles: ADMIN }, store.adminCtx);
  await sheetsService.commit([{
    op: 'append', sheet: 'Existing_Customers', rows: [{ mobile: OLD_PARTY, customer_name: 'Old Party', status: 'ACTIVE', added_at: '2020-01-01T00:00:00.000Z' }],
  }]);
  const { variant } = await createColorProduct(store.adminCtx);
  const place = async (mobile, login = ADMIN) => {
    const o = await createDraftOrder(draftOrderSchema.parse({
      customer: { ...CUSTOMER, mobile, whatsapp: '' }, items: [{ variant_id: variant('Black', '32').variant_id, qty: 1 }],
      idempotency_key: `team-type-${Date.now()}-${(n += 1)}`, apply_discount: true,
    }), { customerToken: issueCustomerToken(login).token });
    return row(o.order_number);
  };
  return { ...store, place };
}
const row = async (number) => (await sheetsService.read('Orders', { fresh: true })).find((r) => r.order_number === number);
const summaryType = async (o) => (await sheetsService.read('Order_Items_Summary', { fresh: true })).find((r) => r.order_id === o.order_id).customer_type;
const message = (order) => newOrderMessage({ order, items: [], link: 'x', adminLink: '', placedBy: 'Ramesh' });

test('team order for a first-time customer is New everywhere and keeps the team rules', async () => {
  const { place } = await setup();
  const o = await place(FIRST_TIME);
  assert.equal(o.customer_type, 'Inbound Customer');
  assert.equal(await summaryType(o), 'Calling Customer');
  assert.match(message(o), /Customer: New/);
  assert.equal(o.customer_type_snapshot, 'EXISTING', 'one piece was allowed: existing-customer rules');
  assert.equal((await getOrderAdmin(o.order_id)).totals.existing_customer, false);
  assert.equal((await listOrdersAdmin({ customer_type: 'EXISTING' })).items.length, 0);
  assert.equal((await listOrdersAdmin({ customer_type: 'NEW' })).items[0].customer_type, 'NEW');
});

test('team order for a listed customer, and a listed customer ordering alone, are Existing', async () => {
  const { place } = await setup();
  for (const o of [await place(OLD_PARTY), await place(OLD_PARTY, OLD_PARTY)]) {
    assert.equal(o.customer_type, 'Existing Customer');
    assert.equal(await summaryType(o), 'Existing Customer');
    assert.match(message(o), /Customer: Existing/);
  }
  assert.equal((await listOrdersAdmin({ customer_type: 'EXISTING' })).items.length, 2);
});

test('migration v49 corrects the older team orders and nothing else', async () => {
  const { place } = await setup();
  const first = await place(FIRST_TIME);
  const old = await place(OLD_PARTY);
  const items = (await sheetsService.read('Order_Items_Summary', { fresh: true })).filter((r) => r.order_id === first.order_id);
  await sheetsService.commit([
    { op: 'update', sheet: 'Orders', id: first.order_id, patch: { customer_type: 'Existing Customer' } },
    ...items.map((i) => ({ op: 'update', sheet: 'Order_Items_Summary', id: i.order_item_id, patch: { customer_type: 'Existing Customer' } })),
    // made an existing customer after this order
    { op: 'append', sheet: 'Existing_Customers', rows: [{ mobile: FIRST_TIME, status: 'ACTIVE', added_at: new Date(Date.now() + 60000).toISOString() }] },
  ]);
  await MIGRATIONS.find((m) => m.version === 49).up({ sheets: sheetsService, logger });
  assert.deepEqual(await row(first.order_number), first, 'only the customer type changed back');
  assert.equal(await summaryType(first), 'Calling Customer');
  assert.deepEqual(await row(old.order_number), old);
});
