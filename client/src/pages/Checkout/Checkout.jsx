import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import { useCart } from '../../context/CartContext.jsx';
import { DiscountChoice } from '../../components/DiscountChoice/DiscountChoice.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useSeo } from '../../hooks/index.js';
import { orderApi, saveOrderAccess, newIdempotencyKey } from '../../services/order.js';
import { CartSummary } from '../../components/CartSummary/CartSummary.jsx';
import { MinimumOrderProgress } from '../../components/MinimumOrderProgress/MinimumOrderProgress.jsx';
import { Alert, Field, Messages, PageLoader, Spinner } from '../../components/common/ui.jsx';
import { formatINR, pct, roundRupee } from '../../utils/format.js';
import { INDIAN_STATES } from '../../constants/index.js';
import { CountryStateFields } from '../../components/CountryStateFields/CountryStateFields.jsx';
import { INDIA, isIndia } from '../../utils/countries.js';
import { useCustomer } from '../../context/CustomerContext.jsx';
import { useStore } from '../../context/StoreContext.jsx';
import { customerApi } from '../../services/customer.js';
import { CustomerFinder } from './CustomerFinder.jsx';

const SAVED_KEY = 'nutex_customer_v1';
const IDEM_KEY = 'nutex_checkout_key';
const EMPTY = {
  customer_name: '', business_name: '', mobile: '', whatsapp: '', alternate_mobile: '', email: '', billing_address: '', shipping_address: '',
  same_as_billing: true, city: '', state: '', country: INDIA, pincode: '', gstin: '', aadhaar: '', order_notes: '',
};

function loadSaved() {
  try {
    return { ...EMPTY, ...(JSON.parse(localStorage.getItem(SAVED_KEY) || '{}') || {}), order_notes: '' };
  } catch {
    return EMPTY;
  }
}

const digitsOf = (v) => String(v || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
const stateOption = (v) => INDIAN_STATES.find((s) => s.toLowerCase() === String(v || '').trim().toLowerCase()) || '';

// India: 10-digit number. Abroad: with the country code (+971 50 123 4567);
// an Indian number works there too.
const phoneOf = (v) => {
  const raw = String(v || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (/^(\+|00)/.test(raw) && !/^(00)?91/.test(digits)) return `+${digits.replace(/^00/, '')}`;
  return digits.replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
};
const phoneOk = (v, india) => /^[6-9]\d{9}$/.test(phoneOf(v)) || (!india && /^\+[1-9]\d{6,14}$/.test(phoneOf(v)));

function validate(f, { mobileOptional = false } = {}) {
  const e = {};
  const india = isIndia(f.country);
  const what = (name) => (india ? `Enter a valid 10-digit ${name}` : `Enter the ${name} with the country code, e.g. +971 50 123 4567`);
  if (f.customer_name.trim().length < 2) e.customer_name = 'Enter your name';
  if (f.business_name.trim().length < 2) e.business_name = 'Enter your business / shop name';
  if (!(mobileOptional && !f.mobile.trim()) && !phoneOk(f.mobile, india)) e.mobile = what('mobile number');
  if (f.whatsapp && !phoneOk(f.whatsapp, india)) e.whatsapp = what('WhatsApp number');
  if (f.alternate_mobile && !phoneOk(f.alternate_mobile, india)) e.alternate_mobile = what('alternate number');
  else if (f.alternate_mobile && phoneOf(f.alternate_mobile) === phoneOf(f.mobile)) e.alternate_mobile = 'Must be different from the main mobile number';
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email)) e.email = 'Enter a valid email';
  if (f.billing_address.trim().length < 5) e.billing_address = 'Enter the billing address';
  if (!f.same_as_billing && f.shipping_address.trim().length < 5) e.shipping_address = 'Enter the shipping address';
  if (f.city.trim().length < 2) e.city = 'Enter city';
  if (f.state.trim().length < 2) e.state = 'Select state';
  if (india && !/^[1-9]\d{5}$/.test(f.pincode.trim())) e.pincode = 'Enter a valid 6-digit pincode';
  if (!india && f.pincode.trim() && !/^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/.test(f.pincode.trim())) e.pincode = 'Enter a valid postal / ZIP code';
  if (india && f.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(f.gstin.trim().toUpperCase())) e.gstin = 'Enter a valid 15-character GSTIN';
  const aadhaar = String(f.aadhaar || '').replace(/[\s-]/g, '');
  if (india && !f.gstin.trim() && aadhaar && !/^[2-9]\d{11}$/.test(aadhaar)) e.aadhaar = 'Enter a valid 12-digit Aadhaar number';
  return e;
}

export default function Checkout() {
  const cart = useCart();
  const toast = useToast();
  const customer = useCustomer();
  // an admin number orders for different customers: start with empty details
  const [form, setForm] = useState(() => (customer.isAdmin ? { ...EMPTY } : loadSaved()));
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState(null);
  // order just placed: go to its payment (QR) page. Checked before the
  // empty-cart redirect, which would otherwise win once the cart is cleared.
  const [placed, setPlaced] = useState(null);
  // "Do you wish to less packing charges?"
  const [lessPacking, setLessPacking] = useState(false);
  const { quote } = cart;
  const { settings } = useStore();
  const onlinePay = settings?.online_payment_enabled !== false;
  const verifiedMobile = customer.auth?.mobile || '';
  const isAdmin = customer.isAdmin;
  useSeo({ title: 'Checkout | Nutex Wholesale', noindex: true });

  // The minimum-order exemption is tied to the WhatsApp-verified number
  // (an admin number enters the customer's mobile instead).
  useEffect(() => {
    if (verifiedMobile && !isAdmin) setForm((f) => (f.mobile === verifiedMobile ? f : { ...f, mobile: verifiedMobile }));
  }, [verifiedMobile, isAdmin]);

  // Admin number: a customer picked in "Find customer" (or found by the
  // mobile number typed) fills all the order details.
  const [filledFor, setFilledFor] = useState('');
  const fillFrom = useCallback((c) => {
    const same = !c.shipping_address || c.shipping_address === c.billing_address;
    setForm((f) => ({
      ...f,
      customer_name: c.customer_name || '',
      business_name: c.business_name || '',
      mobile: c.mobile,
      whatsapp: c.whatsapp && c.whatsapp !== c.mobile ? c.whatsapp : '',
      alternate_mobile: c.alternate_mobile || '',
      email: c.email || '',
      billing_address: c.billing_address || '',
      same_as_billing: same,
      shipping_address: same ? '' : c.shipping_address,
      city: c.city || '',
      country: c.country || INDIA,
      state: isIndia(c.country) ? stateOption(c.state) : c.state || '',
      pincode: c.pincode || '',
      gstin: c.gstin || '',
    }));
    setFilledFor(c.mobile);
    setErrors({});
    toast.success(`Details filled for ${c.business_name || c.customer_name || c.mobile}.`);
  }, [toast]);
  useEffect(() => {
    const m = digitsOf(form.mobile);
    if (!isAdmin || !/^[6-9]\d{9}$/.test(m) || m === filledFor) return undefined;
    let live = true;
    customerApi.lookup(m)
      .then((res) => {
        if (!live) return;
        const hit = res.results.find((r) => r.mobile === m);
        if (hit) fillFrom(hit);
        else setFilledFor(m);
      })
      .catch(() => { if (live) setFilledFor(m); });
    return () => { live = false; };
  }, [isAdmin, form.mobile, filledFor, fillFrom]);

  // One idempotency key per checkout attempt: double-clicks / refreshes never create two orders.
  const idemKey = useMemo(() => {
    let k = sessionStorage.getItem(IDEM_KEY);
    if (!k) {
      k = newIdempotencyKey('checkout');
      sessionStorage.setItem(IDEM_KEY, k);
    }
    return k;
  }, []);

  useEffect(() => {
    if (quote && !quote.can_checkout) setServerError(null);
  }, [quote]);

  if (placed) return <Navigate to={`/order/${placed.number}/${placed.offline ? 'thank-you' : 'payment'}`} replace />;
  if (cart.editing) return <Navigate to="/cart" replace />;
  if (!cart.items.length) return <Navigate to="/cart" replace />;
  if (!quote) return <PageLoader label="Preparing checkout…" />;

  const packingOff = lessPacking && quote.packing_choice ? quote.packing_charges : 0;
  const set = (k) => (e) => {
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };
  const setPlace = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((x) => ({ ...x, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) }));
  };
  const india = isIndia(form.country);
  const phoneHint = india ? undefined : 'With the country code, e.g. +971 50 123 4567';

  const submit = async (e) => {
    e.preventDefault();
    const v = validate(form, { mobileOptional: isAdmin });
    setErrors(v);
    if (Object.keys(v).length) {
      toast.error('Please complete the highlighted fields.');
      return;
    }
    setSubmitting(true);
    setServerError(null);
    try {
      const res = await orderApi.createDraft({
        // admin number without a customer number: the order uses the admin number
        customer: {
          ...form,
          mobile: isAdmin && !form.mobile.trim() ? verifiedMobile : form.mobile,
          // GST and Aadhaar only for an Indian address
          gstin: india ? form.gstin.trim().toUpperCase() : '',
          aadhaar: india && !form.gstin.trim() ? String(form.aadhaar || '').replace(/[\s-]/g, '') : '',
        },
        items: cart.items.map(({ variant_id, qty }) => ({ variant_id, qty })),
        idempotency_key: idemKey,
        client_final_payable: quote.final_payable,
        less_packing: packingOff > 0,
        apply_discount: cart.applyDiscount,
        sample: cart.sample,
      });
      saveOrderAccess(res.order_number, res.access_token, { final_payable: res.order?.totals?.final_payable, business: form.business_name });
      if (!isAdmin) {
        try {
          // never keep the Aadhaar number in the browser
          const { order_notes: _n, aadhaar: _a, ...remember } = form;
          localStorage.setItem(SAVED_KEY, JSON.stringify(remember));
        } catch { /* ignore */ }
      }
      sessionStorage.removeItem(IDEM_KEY);
      const offline = res.order?.payment_mode === 'OFFLINE';
      setPlaced({ number: res.order_number, offline });
      cart.clear();
      toast.success(offline ? `Order ${res.order_number} placed. Thank you!` : `Order ${res.order_number} created. Scan the QR code to pay.`);
    } catch (err) {
      setServerError(err);
      if (Array.isArray(err.details)) {
        const fieldErrors = {};
        for (const d of err.details) if (d.path?.startsWith('customer.')) fieldErrors[d.path.slice(9)] = d.message;
        setErrors((x) => ({ ...x, ...fieldErrors }));
      }
      if (['STOCK_CHANGED', 'PRICE_CHANGED', 'MIN_ORDER_NOT_MET'].includes(err.code)) {
        sessionStorage.removeItem(IDEM_KEY);
        cart.refreshQuote();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container page">
      <div className="step-list">
        <span className="step-pill done"><i>1</i> Cart</span><span className="step-sep" />
        <span className="step-pill on"><i>2</i> Details</span><span className="step-sep" />
        <span className="step-pill"><i>3</i> {onlinePay ? 'Payment' : 'Confirmation'}</span>
      </div>
      <h1 className="page-title">{cart.sample ? 'Sample order checkout' : 'Checkout'}</h1>
      <form className="two-col mt-2" onSubmit={submit} noValidate>
        <div className="stack" style={{ gap: 18 }}>
          <section className="card card-pad">
            <h2 className="card-title">Business &amp; contact details</h2>
            <div className="form-grid">
              {isAdmin && <CustomerFinder onPick={fillFrom} />}
              <Field label="Customer name" required error={errors.customer_name}><input className="input" value={form.customer_name} onChange={set('customer_name')} autoComplete="name" aria-invalid={!!errors.customer_name} /></Field>
              <Field label="Business / shop name" required error={errors.business_name}><input className="input" value={form.business_name} onChange={set('business_name')} autoComplete="organization" aria-invalid={!!errors.business_name} /></Field>
              {isAdmin ? (
                <Field
                  label="Customer's mobile number"
                  error={errors.mobile}
                  hint={<>Logged in with admin number +91 {customer.auth.mobile_masked} ✓ · a known customer's details fill in automatically. The order and bill show this number. Blank = your admin number.</>}
                >
                  <input className="input" value={form.mobile} onChange={set('mobile')} inputMode="tel" autoComplete="off" placeholder={india ? "Customer's 10-digit mobile" : '+971 50 123 4567'} aria-invalid={!!errors.mobile} />
                </Field>
              ) : (
              <Field
                label="Mobile number"
                required
                error={errors.mobile}
                hint={verifiedMobile ? (
                  <>
                    Verified existing customer ✓ ·{' '}
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        if (window.confirm('Use a different number? The existing-customer benefits (lower minimum, loose pieces) will be removed for this order.')) {
                          customer.logout();
                          setForm((f) => ({ ...f, mobile: '' }));
                        }
                      }}
                    >
                      use a different number
                    </button>
                  </>
                ) : phoneHint}
              >
                <input className="input" value={form.mobile} onChange={set('mobile')} inputMode="tel" autoComplete="tel" placeholder={india ? '10-digit mobile' : '+971 50 123 4567'} aria-invalid={!!errors.mobile} readOnly={!!verifiedMobile} style={verifiedMobile ? { background: '#f3fbf6' } : undefined} />
              </Field>
              )}
              <Field label="WhatsApp number" hint="Leave blank if same as mobile" error={errors.whatsapp}><input className="input" value={form.whatsapp} onChange={set('whatsapp')} inputMode="tel" aria-invalid={!!errors.whatsapp} /></Field>
              <Field label="Alternate mobile (optional)" hint="Another number you use - it can also be used later to log in as an existing customer" error={errors.alternate_mobile} className="span-2"><input className="input" value={form.alternate_mobile} onChange={set('alternate_mobile')} inputMode="tel" placeholder="Second mobile / WhatsApp number" aria-invalid={!!errors.alternate_mobile} /></Field>
              <Field label="Email (optional)" error={errors.email} className="span-2"><input className="input" type="email" value={form.email} onChange={set('email')} autoComplete="email" aria-invalid={!!errors.email} /></Field>
              {india && <Field label="GST number (optional)" hint="For a GST invoice" error={errors.gstin} className="span-2"><input className="input" value={form.gstin} onChange={set('gstin')} style={{ textTransform: 'uppercase' }} maxLength={15} aria-invalid={!!errors.gstin} /></Field>}
              {india && !form.gstin.trim() && (
                <Field label="Aadhaar number (if no GST, optional)" hint="Only the last 4 digits are saved and printed on the bill (XXXX XXXX 1234)." error={errors.aadhaar} className="span-2">
                  <input className="input" value={form.aadhaar || ''} onChange={set('aadhaar')} inputMode="numeric" autoComplete="off" maxLength={14} placeholder="12-digit Aadhaar number" aria-invalid={!!errors.aadhaar} />
                </Field>
              )}
            </div>
          </section>
          <section className="card card-pad">
            <h2 className="card-title">Address</h2>
            <div className="form-grid">
              <Field label="Billing address" required error={errors.billing_address} className="span-2"><textarea className="textarea" value={form.billing_address} onChange={set('billing_address')} autoComplete="street-address" aria-invalid={!!errors.billing_address} /></Field>
              <label className="check span-2"><input type="checkbox" checked={form.same_as_billing} onChange={set('same_as_billing')} /> Shipping address is the same as billing</label>
              {!form.same_as_billing && (
                <Field label="Shipping address" required error={errors.shipping_address} className="span-2"><textarea className="textarea" value={form.shipping_address} onChange={set('shipping_address')} aria-invalid={!!errors.shipping_address} /></Field>
              )}
              <Field label="City" required error={errors.city}><input className="input" value={form.city} onChange={set('city')} autoComplete="address-level2" aria-invalid={!!errors.city} /></Field>
              <CountryStateFields form={form} onChange={setPlace} errors={errors} />
              <Field label="Order notes (optional)" className="span-2"><textarea className="textarea" value={form.order_notes} onChange={set('order_notes')} maxLength={1000} placeholder="Packing or delivery instructions" /></Field>
            </div>
          </section>
          <section className="card card-pad">
            <h2 className="card-title">Review your order</h2>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Product</th><th>Variant</th><th className="right">Qty</th><th className="right">MRP</th><th className="right">Disc.</th><th className="right">Price</th><th className="right">Total</th></tr></thead>
                <tbody>
                  {quote.lines.map((l) => (
                    <tr key={l.key}>
                      <td><div style={{ fontWeight: 600 }}>{l.product_name}</div><div className="tiny soft">{l.sku}</div>{l.issue && <div className="field-error">{l.issue.message}</div>}</td>
                      <td className="small">{[l.color_name, l.size_name && `Size ${l.size_name}`, l.box_label].filter(Boolean).join(' · ')}</td>
                      <td className="right num">{l.qty}</td>
                      <td className="right num">{formatINR(l.unit_mrp)}</td>
                      <td className="right num">{l.discount_percent !== null ? pct(l.discount_percent) : '—'}</td>
                      <td className="right num">{formatINR(l.unit_price)}</td>
                      <td className="right num"><strong>{formatINR(l.line_total)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Link to="/cart" className="link small mt-2" style={{ display: 'inline-block' }}>Edit cart</Link>
          </section>
        </div>

        <aside className="sticky-col stack">
          <div className="card card-pad"><CartSummary quote={quote} lessPacking={packingOff} /></div>
          {quote.packing_choice && (
            <label className={`packing-choice${lessPacking ? ' is-on' : ''}`}>
              <input type="checkbox" checked={lessPacking} onChange={(e) => setLessPacking(e.target.checked)} />
              <span>
                <strong>Do you wish to less packing charges?</strong>
                <span className="small">Tick to take <strong>{formatINR(quote.packing_charges)}</strong> off this order.</span>
                <span className="tiny soft">{quote.packing_breakdown.map((b) => `${b.category_name}: ${b.pieces} pcs × ₹${b.rate}`).join(' · ')}</span>
              </span>
            </label>
          )}
          <DiscountChoice quote={quote} />
          <MinimumOrderProgress quote={quote} />
          <Messages messages={quote.messages.filter((m) => m.type !== 'success')} />
          {serverError && (
            <Alert type="error">
              {serverError.message}
              {['STOCK_CHANGED', 'PRICE_CHANGED'].includes(serverError.code) && <> <Link to="/cart" className="link">Review cart</Link></>}
            </Alert>
          )}
          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={!quote.can_checkout || submitting || cart.quoting}>
            {submitting ? <Spinner small /> : <Lock />} Place order · {formatINR(roundRupee(Math.max(0, quote.final_payable - packingOff)))}
          </button>
          <div className="info-tile"><ShieldCheck /> {onlinePay
            ? 'Your order number is created now. You can still edit the order until you submit payment confirmation.'
            : 'Your order number is created now. Our team will contact you to confirm the order and payment - nothing is paid on the website.'}</div>
        </aside>
      </form>
    </div>
  );
}
