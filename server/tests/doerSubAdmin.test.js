import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshStore, createColorProduct, CUSTOMER } from './helpers/fixtures.js';
import { createSubAdmin } from '../services/authService.js';
import { issueCustomerToken } from '../services/existingCustomerService.js';
import { createDraftOrder } from '../services/orderService.js';
import { updateSettings } from '../services/settingsService.js';
import { sheetsService } from '../services/sheetsService.js';
import { subAdminSchema, draftOrderSchema } from '../utils/validation.js';

// Orders sheet "doer": the sub admin who made the bill (Ramesh) - not always Mayank.

const RAMESH = '9812345670';
const OWNER = '9811122233';
let n = 0;
const idem = () => `doer-${Date.now()}-${(n += 1)}`;

async function setup() {
  const store = await freshStore({ existingMinimum: 0 });
  await updateSettings({ minimum_order_value: 0, admin_order_mobiles: OWNER }, store.adminCtx);
  await createSubAdmin(subAdminSchema.parse({ name: 'Ramesh', mobile: RAMESH, password: 'Ramesh-pass-2026' }), store.adminCtx);
  const { variant } = await createColorProduct(store.adminCtx);
  const items = [{ variant_id: variant('Black', '32').variant_id, qty: 1 }];
  const place = async (token = '') => {
    const created = await createDraftOrder(
      draftOrderSchema.parse({ customer: { ...CUSTOMER, mobile: '9123456789', whatsapp: '' }, items, idempotency_key: idem(), apply_discount: true }),
      { customerToken: token },
    );
    return (await sheetsService.read('Orders', { fresh: true })).find((o) => o.order_number === created.order_number);
  };
  return { ...store, place };
}

test('a bill made by the sub admin Ramesh has doer Ramesh (Orders and Order_Items_Summary)', async () => {
  const { place } = await setup();
  const order = await place(issueCustomerToken(RAMESH).token);
  assert.equal(order.placed_by_mobile, RAMESH);
  assert.equal(order.doer, 'Ramesh');
  const summary = (await sheetsService.read('Order_Items_Summary', { fresh: true })).filter((r) => r.order_id === order.order_id);
  assert.ok(summary.length && summary.every((r) => r.doer === 'Ramesh'));
});

test('the owner number and customers keep the fixed doer of the Settings (Mayank)', async () => {
  const { place } = await setup();
  assert.equal((await place(issueCustomerToken(OWNER).token)).doer, 'Mayank', 'owner number');
  assert.equal((await place('')).doer, 'Mayank', 'customer ordering himself');
});
