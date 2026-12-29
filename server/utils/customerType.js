import { CUSTOMER_TYPE } from '../config/constants.js';

export const EXISTING_CUSTOMER_LABEL = 'Existing Customer';

/**
 * Is the order's own customer an existing or a new one (what the team sees)?
 * customer_type_snapshot holds the RULES the order was priced with: an order
 * made with an admin number always has the existing-customer rules, also for a
 * first-time customer. So there only Orders.customer_type counts (customer's
 * number in the Existing_Customers list when the order was placed).
 */
export function customerTypeOf(order) {
  if (order?.customer_type === EXISTING_CUSTOMER_LABEL) return CUSTOMER_TYPE.EXISTING;
  return verifiedExisting(order) ? CUSTOMER_TYPE.EXISTING : CUSTOMER_TYPE.NEW;
}

/** The customer logged in as an existing customer themselves (no admin number). */
export function verifiedExisting(order) {
  return order?.customer_type_snapshot === CUSTOMER_TYPE.EXISTING && !String(order.placed_by_mobile || '').trim();
}
