import { api } from './api.js';
import { customerHeader } from './customer.js';

// Order access tokens issued by the server are remembered on this device so
// the customer can come back to "My orders" without re-verifying.
const KEY = 'nutex_orders_v1';

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export function saveOrderAccess(orderNumber, token, meta = {}) {
  try {
    const all = readAll();
    all[orderNumber] = { token, saved_at: new Date().toISOString(), ...meta };
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

export function getOrderToken(orderNumber) {
  return readAll()[orderNumber]?.token || '';
}

/**
 * The order link in the customer's WhatsApp carries the access token (?t=):
 * remember it on this phone and take it out of the address bar.
 */
export function adoptOrderTokenFromUrl(orderNumber) {
  try {
    const url = new URL(window.location.href);
    const t = url.searchParams.get('t');
    if (!t) return;
    if (/^[\w-]{20,100}$/.test(t)) saveOrderAccess(orderNumber, t);
    url.searchParams.delete('t');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    /* ignore */
  }
}

export function listSavedOrders() {
  return Object.entries(readAll())
    .map(([order_number, v]) => ({ order_number, ...v }))
    .sort((a, b) => (a.saved_at < b.saved_at ? 1 : -1));
}

const tokenHeader = (orderNumber) => ({ 'X-Order-Token': getOrderToken(orderNumber) });

export const orderApi = {
  quote: (items, opts, applyDiscount = false, sample = false) => api.post('/api/cart/quote', { items, apply_discount: applyDiscount, sample }, { ...opts, headers: customerHeader() }),
  createDraft: (payload) => api.post('/api/orders/draft', payload, { headers: customerHeader() }),
  active: (orders) => api.post('/api/orders/active', { orders: orders.map(({ order_number, token }) => ({ order_number, token })) }),
  track: (order_number, mobile) => api.post('/api/orders/track', { order_number, mobile }),
  get: (n) => api.get(`/api/orders/${encodeURIComponent(n)}`, { headers: tokenHeader(n) }),
  update: (n, items, client_final_payable, less_packing) => api.put(`/api/orders/${encodeURIComponent(n)}`, { items, client_final_payable, less_packing }, { headers: tokenHeader(n) }),
  recalculate: (n, items, opts) => api.post(`/api/orders/${encodeURIComponent(n)}/recalculate`, items ? { items } : {}, { ...opts, headers: tokenHeader(n) }),
  lock: (n) => api.post(`/api/orders/${encodeURIComponent(n)}/lock`, {}, { headers: tokenHeader(n) }),
  cancel: (n, reason) => api.post(`/api/orders/${encodeURIComponent(n)}/cancel`, { reason }, { headers: tokenHeader(n) }),
  // order bill PDF (after the payment is submitted)
  bill: async (n) => {
    const res = await fetch(`/api/orders/${encodeURIComponent(n)}/bill`, { headers: tokenHeader(n), credentials: 'same-origin' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Object.assign(new Error(body?.error?.message || 'Could not download the bill.'), { code: body?.error?.code, status: res.status });
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1];
    return { blob: await res.blob(), filename: name || `Bill_${n}.pdf` };
  },
  submitPayment: (n, form) => api.upload(`/api/orders/${encodeURIComponent(n)}/payment`, form, { headers: tokenHeader(n) }),
};

export function newIdempotencyKey(prefix = 'k') {
  const rand = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9-]/g, '');
  return `${prefix}-${rand}`.slice(0, 90);
}
