import { formatINR, pct, roundRupee } from '../../utils/format.js';

// lessPacking: amount the customer chose to take off at checkout (0 = not chosen)
export function CartSummary({ quote, title = 'Order summary', lessPacking = 0 }) {
  if (!quote) return null;
  const blended = quote.effective_discount_percent !== quote.discount_percent && quote.discount_amount > 0;
  const exact = Math.max(0, quote.final_payable - lessPacking);
  const total = roundRupee(exact);
  const roundOff = Math.round((total - exact) * 100) / 100;
  return (
    <div>
      {title && <h3 className="card-title">{title}</h3>}
      <div className="summary-row"><span>Gross MRP total</span><strong>{formatINR(quote.gross_mrp_subtotal)}</strong></div>
      <div className="summary-row">
        <span>Discount{quote.current_slab ? ` (slab ${pct(quote.current_slab.discount_percent)})` : ''}</span>
        <strong>{pct(blended ? quote.effective_discount_percent : quote.discount_percent)}{blended ? ' avg' : ''}</strong>
      </div>
      <div className="summary-row"><span>Discount amount</span><strong style={{ color: 'var(--success-700)' }}>− {formatINR(quote.discount_amount)}</strong></div>
      <div className="summary-row"><span>Total quantity</span><strong>{quote.total_qty} {quote.total_pieces !== quote.total_qty ? `(${quote.total_pieces} pcs)` : 'pcs'}</strong></div>
      <div className="summary-row">
        <span>{quote.sample ? 'Minimum sample order' : 'Minimum wholesale order'}</span>
        <strong>{quote.minimum_order_waived ? quote.sample ? 'Not applicable' : 'Not applicable (existing customer)' : formatINR(quote.minimum_order_value)}</strong>
      </div>
      {!quote.minimum_order_met && quote.total_qty > 0 && (
        <div className="summary-row"><span>Amount remaining to minimum</span><strong style={{ color: 'var(--warning-700)' }}>{formatINR(quote.amount_to_minimum)}</strong></div>
      )}
      {lessPacking > 0 && (
        <div className="summary-row"><span>Less: Packing charges</span><strong style={{ color: 'var(--success-700)' }}>− {formatINR(lessPacking)}</strong></div>
      )}
      {roundOff !== 0 && (
        <div className="summary-row"><span>Round off</span><strong>{roundOff > 0 ? '+' : '−'} {formatINR(Math.abs(roundOff))}</strong></div>
      )}
      <div className="summary-total"><span>{quote.sample ? 'Final sample total' : 'Final wholesale total'}</span><strong>{formatINR(total)}</strong></div>
      {quote.gst_percent > 0 && <div className="tiny soft right">{quote.gst_percent}% GST included</div>}
    </div>
  );
}
