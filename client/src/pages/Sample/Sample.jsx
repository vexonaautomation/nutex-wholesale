import { Link, useSearchParams } from 'react-router-dom';
import { PackageX } from 'lucide-react';
import { useStore } from '../../context/StoreContext.jsx';
import { useCart } from '../../context/CartContext.jsx';
import Shop from '../Shop/Shop.jsx';
import { EmptyState, PageLoader } from '../../components/common/ui.jsx';
import { formatINR, pct } from '../../utils/format.js';

function Intro({ settings }) {
  return (
    <section className="sample-intro">
      <div className="grow">
        <h2>Order samples</h2>
        <p>Check the quality before you stock up. Pick single pieces in any colour and size.</p>
      </div>
      <dl>
        <div><dt>{pct(settings.sample_discount_percent)} off</dt><dd>on MRP</dd></div>
        <div><dt>{formatINR(settings.sample_minimum_order_value)}</dt><dd>minimum order</dd></div>
      </dl>
    </section>
  );
}

/** Sample section: loose pieces for everybody with its own cart, discount and minimum. */
export default function Sample() {
  const { settings, categories } = useStore();
  const cart = useCart();
  const [params] = useSearchParams();
  if (!settings) return <PageLoader />;
  if (settings.sample_enabled === false) {
    return (
      <div className="container page">
        <EmptyState icon={PackageX} title="Samples are not available right now" action={<Link to="/shop" className="btn btn-primary">Browse wholesale</Link>}>Please contact our team for samples.</EmptyState>
      </div>
    );
  }
  // a wholesale order is being edited: samples cannot go into it
  if (cart.editing && !cart.sample) {
    return (
      <div className="container page">
        <EmptyState icon={PackageX} title={`You are editing order ${cart.editing.order_number}`} action={<Link to="/cart" className="btn btn-primary">Review the order</Link>}>Update the order or cancel editing first, then order samples separately.</EmptyState>
      </div>
    );
  }
  if (!cart.sample) return <PageLoader />; // the sample cart is being opened
  const slug = params.get('category');
  const category = categories.find((c) => c.slug === slug) || null;
  return <Shop key={slug || 'all'} sample category={category} intro={<Intro settings={settings} />} />;
}
