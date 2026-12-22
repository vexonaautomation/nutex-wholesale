// Extra columns of the Orders sheet for the team (BD..BG in the standard
// column order): who handles the order, a bill link, the packing person and
// the type of customer.
//  - customer_type: "Existing Customer" when the order's mobile (or its
//    alternate number) is in the Existing_Customers list, else "Inbound Customer"
//  - doer: the sub admin who made the order (e.g. Ramesh), else fixed per type -
//    Settings doer_existing_customer (Mayank since v38) / doer_inbound_customer (Mayank)
//  - bill_link: bill PDF that opens without a login (signed, does not expire)
import { config } from '../config/env.js';
import { CUSTOMER_TYPE } from '../config/constants.js';
import { numbersOf } from './existingCustomerService.js';
import { adminBillToken } from './orderAlertService.js';
import { normalizeMobile } from '../utils/orderToken.js';

export const CUSTOMER_TYPE_LABEL = { EXISTING: 'Existing Customer', INBOUND: 'Inbound Customer' };
const SHEET_LINK_DAYS = 36500; // the sheet keeps the link for good

const isActive = (row) => String(row.status || 'ACTIVE').trim().toUpperCase() !== 'INACTIVE';

export function isExistingOrder(order, existingRows) {
  if (order.customer_type_snapshot === CUSTOMER_TYPE.EXISTING) return true;
  const mine = [order.mobile_snapshot, order.alternate_mobile_snapshot].map(normalizeMobile).filter(Boolean);
  return (existingRows || []).some((r) => isActive(r) && numbersOf(r).some((m) => mine.includes(m)));
}

// Was the customer in the Existing_Customers list WHEN the order was placed?
// A customer added later (e.g. after their first paid order) stays a
// calling / inbound customer on the orders before. A row without a readable
// added_at counts as in the list from the start.
export function existingAtOrder(order, existingRows) {
  if (order.customer_type_snapshot === CUSTOMER_TYPE.EXISTING) return true;
  const mine = [order.mobile_snapshot, order.alternate_mobile_snapshot].map(normalizeMobile).filter(Boolean);
  const placed = Date.parse(order.created_at);
  return (existingRows || []).some((r) => {
    if (!isActive(r) || !numbersOf(r).some((m) => mine.includes(m))) return false;
    const added = Date.parse(r.added_at);
    return !Number.isFinite(added) || !Number.isFinite(placed) || added <= placed;
  });
}

export function siteBaseUrl(baseUrl) {
  return String(baseUrl || config.frontendUrl || config.keepAlive.url || '').replace(/\/+$/, '');
}

export function billLink(orderId, baseUrl) {
  const base = siteBaseUrl(baseUrl);
  return base ? `${base}/api/admin-bill/${adminBillToken(orderId, { days: SHEET_LINK_DAYS })}` : '';
}

/** Name of the sub admin whose number placed the order ('' = a customer, the owner or an admin number). */
export function subAdminDoer(order, adminRows) {
  const m = normalizeMobile(order?.placed_by_mobile || '');
  if (!m) return '';
  const row = (adminRows || []).find((a) => a.role === 'SUB_ADMIN' && normalizeMobile(a.mobile || '') === m);
  return String(row?.name || '').trim();
}

/** { customer_type, doer, bill_link } for one order. */
export function orderSheetColumns(order, {
  existingRows, settings, baseUrl, adminRows,
}) {
  const existing = isExistingOrder(order, existingRows);
  return {
    customer_type: existing ? CUSTOMER_TYPE_LABEL.EXISTING : CUSTOMER_TYPE_LABEL.INBOUND,
    // the person who made the bill handles the order; otherwise the fixed name of the customer type
    doer: subAdminDoer(order, adminRows)
      || String((existing ? settings?.doer_existing_customer : settings?.doer_inbound_customer) || 'Mayank').trim(),
    bill_link: billLink(order.order_id, baseUrl),
  };
}
