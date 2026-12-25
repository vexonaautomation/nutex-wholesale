import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { loadCart, saveCart } from '../services/cart.js';
import { orderApi } from '../services/order.js';
import { useCustomer } from './CustomerContext.jsx';

const CartContext = createContext(null);

// The wholesale cart and the Sample section cart never mix (different
// discount and minimum): one is in use, the other waits in `saved`.
const cartName = (sample) => (sample ? 'sample' : 'wholesale');
const savedItems = (c, sample) => c.saved?.[cartName(sample)] || [];
const switchCart = (c, sample) => (c.sample === sample ? c : {
  ...c,
  sample,
  items: savedItems(c, sample),
  saved: { ...c.saved, [cartName(c.sample === true)]: c.items, [cartName(sample)]: [] },
});

/**
 * Cart = list of { variant_id, product_id, qty } in the browser.
 * Every change triggers a SERVER quote (debounced) that recalculates prices,
 * discount slab, minimum order and stock. In "edit order" mode the quote is
 * computed against the existing unpaid order (its own reservations count).
 * The Sample section has its own cart (cart.sample).
 */
export function CartProvider({ children }) {
  const [cart, setCart] = useState(loadCart);
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState(null);
  const reqId = useRef(0);
  // re-quote whenever the customer logs in/out as an existing customer
  const customerToken = useCustomer()?.auth?.token || '';

  useEffect(() => saveCart(cart), [cart]);

  // keep tabs in sync
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === 'nutex_cart_v1') setCart(loadCart());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const refreshQuote = useCallback(async (current = cart) => {
    const id = (reqId.current += 1);
    if (!current.items.length && !current.editing) {
      setQuote(null);
      setQuoting(false);
      return null;
    }
    setQuoting(true);
    try {
      const items = current.items.map(({ variant_id, qty }) => ({ variant_id, qty }));
      const q = current.editing
        ? (await orderApi.recalculate(current.editing.order_number, items)).quote
        : await orderApi.quote(items, undefined, current.apply_discount === true, current.sample === true);
      if (id === reqId.current) {
        setQuote(q);
        setQuoteError(null);
      }
      return q;
    } catch (err) {
      if (id === reqId.current) setQuoteError(err);
      return null;
    } finally {
      if (id === reqId.current) setQuoting(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, customerToken]);

  useEffect(() => {
    const t = setTimeout(() => refreshQuote(cart), 250);
    return () => clearTimeout(t);
  }, [cart, refreshQuote]);

  const addItems = useCallback((lines) => {
    setCart((c) => {
      const items = c.items.map((i) => ({ ...i }));
      for (const l of lines) {
        if (!l.qty) continue;
        const found = items.find((i) => i.variant_id === l.variant_id);
        if (found) found.qty += l.qty;
        else items.push({ variant_id: l.variant_id, product_id: l.product_id, qty: l.qty });
      }
      return { ...c, items };
    });
  }, []);

  const setQty = useCallback((variantId, qty) => {
    const q = Math.max(0, Math.floor(Number(qty) || 0));
    setCart((c) => ({
      ...c,
      items: q > 0 ? c.items.map((i) => (i.variant_id === variantId ? { ...i, qty: q } : i)) : c.items.filter((i) => i.variant_id !== variantId),
    }));
  }, []);

  // product page: the quantity typed IS the cart quantity (adds, changes or removes the line)
  const setLineQty = useCallback((variantId, productId, qty) => {
    const q = Math.max(0, Math.floor(Number(qty) || 0));
    setCart((c) => {
      if (q <= 0) return { ...c, items: c.items.filter((i) => i.variant_id !== variantId) };
      if (c.items.some((i) => i.variant_id === variantId)) {
        return { ...c, items: c.items.map((i) => (i.variant_id === variantId ? { ...i, qty: q } : i)) };
      }
      return { ...c, items: [...c.items, { variant_id: variantId, product_id: productId, qty: q }] };
    });
  }, []);

  const removeItem = useCallback((variantId) => {
    setCart((c) => ({ ...c, items: c.items.filter((i) => i.variant_id !== variantId) }));
  }, []);

  // change size / colour / box of a cart line
  const changeVariant = useCallback((fromId, toId) => {
    if (fromId === toId) return;
    setCart((c) => {
      const from = c.items.find((i) => i.variant_id === fromId);
      if (!from) return c;
      const rest = c.items.filter((i) => i.variant_id !== fromId).map((i) => ({ ...i }));
      const existing = rest.find((i) => i.variant_id === toId);
      if (existing) existing.qty += from.qty;
      else rest.push({ ...from, variant_id: toId });
      return { ...c, items: rest };
    });
  }, []);

  const clear = useCallback(() => setCart((c) => ({ ...c, items: [], editing: null, apply_discount: false })), []);
  // Sample section <-> wholesale (never while an order is being edited)
  const setSample = useCallback((on) => {
    setCart((c) => (c.editing ? c : switchCart({ ...c, sample: c.sample === true }, on === true)));
  }, []);
  // owner / main admin only (the server ignores it for everyone else)
  const setApplyDiscount = useCallback((on) => setCart((c) => ({ ...c, apply_discount: on === true })), []);

  const startEditOrder = useCallback((order) => {
    setCart((c) => ({
      // the other cart (sample / wholesale) is kept for later
      saved: (c.sample === true) === (order.sample === true) ? c.saved : { ...c.saved, [cartName(c.sample === true)]: c.items },
      sample: order.sample === true,
      items: order.items.map((i) => ({ variant_id: i.variant_id, product_id: i.product_id, qty: i.qty })),
      editing: { order_number: order.order_number, less_packing: order.totals?.less_packing === true },
    }));
  }, []);

  const stopEditing = useCallback(() => setCart((c) => ({
    ...c, editing: null, items: savedItems(c, c.sample === true), saved: { ...c.saved, [cartName(c.sample === true)]: [] },
  })), []);

  // the old total is of the other cart: never show it for this one
  const sample = cart.sample === true;
  const [quoteSample, setQuoteSample] = useState(sample);
  if (quoteSample !== sample) {
    setQuoteSample(sample);
    setQuote(null);
    setQuoting(cart.items.length > 0);
  }

  const value = useMemo(() => ({
    items: cart.items,
    editing: cart.editing,
    sample,
    otherCount: savedItems(cart, !sample).length,
    setSample,
    applyDiscount: cart.apply_discount === true,
    setApplyDiscount,
    count: cart.items.reduce((s, i) => s + i.qty, 0),
    lines: cart.items.length,
    quote,
    quoting,
    quoteError,
    refreshQuote: () => refreshQuote(cart),
    addItems,
    setQty,
    setLineQty,
    removeItem,
    changeVariant,
    clear,
    startEditOrder,
    stopEditing,
  }), [cart, sample, setSample, quote, quoting, quoteError, refreshQuote, addItems, setQty, setLineQty, removeItem, changeVariant, clear, setApplyDiscount, startEditOrder, stopEditing]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);
