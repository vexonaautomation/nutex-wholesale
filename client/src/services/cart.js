// The cart is a browser-side convenience only. LOCAL STORAGE IS NOT THE
// DATABASE: prices/stock are always re-calculated by the server, and orders
// are only created in Google Sheets through the API.
const KEY = 'nutex_cart_v1';

const cleanItems = (list) => (Array.isArray(list) ? list : [])
  .filter((i) => i && typeof i.variant_id === 'string' && Number(i.qty) > 0)
  .map((i) => ({ variant_id: i.variant_id, product_id: i.product_id || '', qty: Math.floor(Number(i.qty)) }));

export function loadCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || !Array.isArray(raw.items)) return { items: [], editing: null };
    return {
      items: cleanItems(raw.items),
      // Sample section: its own cart. `saved` = items of the cart not in use now.
      sample: raw.sample === true,
      saved: { sample: cleanItems(raw.saved?.sample), wholesale: cleanItems(raw.saved?.wholesale) },
      editing: raw.editing && typeof raw.editing.order_number === 'string' ? raw.editing : null,
      // owner / main admin: "Give discount" ticked
      apply_discount: raw.apply_discount === true,
    };
  } catch {
    return { items: [], editing: null };
  }
}

export function saveCart(cart) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cart));
  } catch {
    /* storage unavailable (private mode) - cart lives in memory only */
  }
}
