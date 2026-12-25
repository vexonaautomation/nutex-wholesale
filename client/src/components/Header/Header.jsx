import { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { BadgeCheck, ChevronDown, Menu, Search, ShoppingBag, Package, PackageSearch, ChevronRight, Shirt, Sparkles, UserRound } from 'lucide-react';
import { useStore } from '../../context/StoreContext.jsx';
import { useCart } from '../../context/CartContext.jsx';
import { useCustomer } from '../../context/CustomerContext.jsx';
import { Drawer } from '../common/Modal.jsx';
import { formatINR } from '../../utils/format.js';
import { discountHeadline } from '../../utils/pricing.js';
import { WhatsAppIcon } from '../common/Icons.jsx';
import { waLink, waNumber } from '../../utils/whatsapp.js';

const titleCase = (s) => s.charAt(0) + s.slice(1).toLowerCase();

/** onError: the logo / size chart from Settings did not load - show the built-in copy (once). */
export const brandFallback = (src) => (e) => {
  if (e.currentTarget.dataset.fallback) return;
  e.currentTarget.dataset.fallback = '1';
  e.currentTarget.src = src;
};

export function Logo({ settings }) {
  const name = settings?.company_name || 'Nutex Apparel Limited';
  return (
    <Link to="/" className="brand" aria-label={`${name} home`}>
      {settings?.company_logo_url ? (
        <img src={settings.company_logo_url} alt={name} onError={brandFallback('/brand/logo.png')} />
      ) : (
        <>
          <span className="brand-mark">N</span>
          <span className="brand-text">
            <span className="brand-name">{name.replace(/\s+(Apparel\s+)?(Limited|Ltd\.?)$/i, '') || name}</span>
            <span className="brand-tag">Wholesale</span>
          </span>
        </>
      )}
    </Link>
  );
}

export function Header() {
  const { settings, groups, slabs } = useStore();
  const cart = useCart();
  const customer = useCustomer();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [q, setQ] = useState('');
  const wa = waNumber(settings);

  // existing customers: their own minimum, else the one in Settings (0 = no minimum)
  const existingMin = Number(customer.auth?.minimum_order_value ?? settings?.existing_customer_minimum_order_value) || 0;
  const loginMin = Number(settings?.existing_customer_minimum_order_value) || 0;
  const sampleOn = settings?.sample_enabled !== false;
  const sampleTerms = `${Number(settings?.sample_discount_percent) || 0}% off MRP · minimum ${formatINR(settings?.sample_minimum_order_value || 0)}`;
  const announcement = settings?.announcement_text
    || (settings && !cart.sample ? (customer.isExisting
      ? `Welcome back · Existing customer - ${existingMin > 0 ? `minimum order ${formatINR(existingMin)}` : 'no minimum order'} · ${discountHeadline(settings, slabs)}`
      : `Wholesale only · Minimum order ${formatINR(settings.minimum_order_value)} (final value after discount)`) : '');

  const onSearch = (e) => {
    e.preventDefault();
    navigate(`${cart.sample ? '/sample' : '/shop'}${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
    setMenuOpen(false);
  };

  return (
    <>
      {announcement && (
        <div className="announce">
          <strong>{announcement}</strong>
          {!customer.isExisting && (
            <button type="button" className="announce-cta" onClick={customer.openLogin}>Existing customer? Login - {loginMin > 0 ? `minimum only ${formatINR(loginMin)}` : 'no minimum'} →</button>
          )}
        </div>
      )}
      <header className="site-header">
        <div className="container header-inner">
          <button type="button" className="btn btn-ghost btn-icon mobile-only" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Menu /></button>
          <Logo settings={settings} />
          <nav className="main-nav" aria-label="Main">
            <NavLink to="/shop" end>Shop All</NavLink>
            <NavLink to="/online" className="nav-online"><Sparkles size={14} /> Online</NavLink>
            {sampleOn && <NavLink to="/sample" className="nav-sample">Sample</NavLink>}
            {groups.map((g) => (
              <div className="nav-group" key={g.name}>
                <button type="button" aria-haspopup="true">{titleCase(g.name)} <ChevronDown size={14} /></button>
                <div className="nav-menu">
                  {g.categories.map((c) => (
                    <Link key={c.category_id} to={`/category/${c.slug}`}>
                      <span>{c.name}</span>
                      <span className="soft small">{c.product_count}</span>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
            <NavLink to="/track-order">Track Order</NavLink>
            <NavLink to="/contact">Contact</NavLink>
          </nav>
          <div className="header-actions">
            <form className="header-search" onSubmit={onSearch} role="search">
              <Search />
              <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products or SKU" aria-label="Search products" />
            </form>
            <button
              type="button"
              className={`btn btn-sm customer-btn ${customer.isExisting ? 'is-verified' : ''}`}
              onClick={customer.openLogin}
              aria-label={customer.isAdmin ? 'Logged in with admin number' : customer.isExisting ? 'Existing customer verified' : 'Existing customer login'}
            >
              {customer.isExisting ? <BadgeCheck /> : <UserRound />}
              <span className="hide-sm">{customer.isAdmin ? 'Admin number' : customer.isExisting ? 'Existing customer' : 'Existing customer?'}</span>
            </button>
            {wa && (
              <a className="btn btn-ghost btn-icon hide-xs" href={waLink(wa, 'Hello Nutex Team, I have a wholesale enquiry.')} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp us">
                <WhatsAppIcon size={20} />
              </a>
            )}
            <Link to="/cart" className="btn btn-ghost btn-icon cart-btn" aria-label={`Cart, ${cart.count} items`}>
              <ShoppingBag />
              {cart.count > 0 && <span className="cart-count">{cart.count > 999 ? '999+' : cart.count}</span>}
            </Link>
          </div>
        </div>
        <div className="container mobile-search">
          <form onSubmit={onSearch} role="search">
            <Search />
            <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products or SKU" aria-label="Search products" enterKeyHint="search" />
          </form>
        </div>
      </header>
      {/* the Sample page itself shows these terms in its heading */}
      {cart.sample && !cart.editing && pathname !== '/sample' && (
        <div className="edit-banner sample-banner">
          <div className="container">
            <strong>Sample order</strong>
            <span>{sampleTerms}</span>
            <span className="grow" />
            <Link className="btn btn-sm" to="/shop">Go to wholesale</Link>
          </div>
        </div>
      )}
      {cart.editing && (
        <div className="edit-banner">
          <div className="container">
            <strong>Editing order {cart.editing.order_number}</strong>
            <span>Changes are saved only when you click “Update order”.</span>
            <span className="grow" />
            <Link className="btn btn-sm btn-dark" to="/cart">Review &amp; update</Link>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const n = cart.editing.order_number;
                cart.stopEditing();
                navigate(`/order/${n}`);
              }}
            >
              Cancel editing
            </button>
          </div>
        </div>
      )}

      <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} title="Menu" side="left">
        <nav className="mobile-nav" onClick={(e) => e.target.closest('a') && setMenuOpen(false)}>
          <Link to="/online" className="mobile-nav-online"><span><Sparkles size={16} /> Online Collection</span> <ChevronRight size={16} /></Link>
          {sampleOn && <Link to="/sample" className="mobile-nav-online"><span><Shirt size={16} /> Order samples</span> <ChevronRight size={16} /></Link>}
          <Link to="/shop">Shop all products <ChevronRight size={16} /></Link>
          {groups.map((g) => (
            <div key={g.name}>
              <h4>{titleCase(g.name)}</h4>
              {g.categories.map((c) => (
                <Link key={c.category_id} to={`/category/${c.slug}`}>{c.name} <span className="soft small">{c.product_count}</span></Link>
              ))}
            </div>
          ))}
          <h4>Orders</h4>
          <button type="button" className="mobile-nav-btn" onClick={() => { setMenuOpen(false); customer.openLogin(); }}>
            {customer.isExisting ? 'Existing customer (verified)' : 'Existing customer login'} <BadgeCheck size={16} />
          </button>
          <Link to="/cart">Cart <ShoppingBag size={16} /></Link>
          <Link to="/my-orders">My orders (pending / history) <Package size={16} /></Link>
          <Link to="/track-order">Track order <PackageSearch size={16} /></Link>
          <Link to="/contact">Contact us <ChevronRight size={16} /></Link>
        </nav>
      </Drawer>
    </>
  );
}
