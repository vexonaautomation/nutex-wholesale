import { calculatePricing, buildPricingMessages } from './priceCalculator.js';
import {
  variantAvailability, lineIssue, availableOf, ISSUE, mixComponents,
} from '../utils/stockValidator.js';
import { INVENTORY_STATUS } from '../config/constants.js';
import {
  isBoxVariant, variantOffered, pcsAllowedFor, PCS_EXISTING_ONLY_MESSAGE,
} from '../utils/sellMode.js';
import { unitMrpForVariant, productOverridePercent, productImages } from './catalogService.js';
import { packingCharges } from '../utils/packing.js';

export const SAMPLE_PCS_ONLY_MESSAGE = 'Samples are sold in loose pieces only. Order full boxes in the wholesale section.';

function mergeItems(items) {
  const merged = new Map();
  for (const it of items || []) {
    if (!it?.variant_id) continue;
    const qty = Math.floor(Number(it.qty) || 0);
    if (qty <= 0) continue;
    merged.set(it.variant_id, (merged.get(it.variant_id) || 0) + qty);
  }
  return merged;
}

export function describeVariant(catalog, product, variant) {
  const isBox = variant ? isBoxVariant(variant) : product?.inventory_mode === 'BOX_WISE';
  const size = variant?.size_id ? catalog.sizesById.get(variant.size_id) : null;
  const color = variant?.color_id ? catalog.colorsById.get(variant.color_id) : null;
  const category = product ? catalog.categoriesById.get(product.category_id) : null;
  const units = isBox ? Number(variant?.units_per_box) || 1 : 1;
  return {
    product_name: product?.product_name || 'Unavailable product',
    product_slug: product?.slug || '',
    product_sku: product?.sku || '',
    sku: variant?.sku || product?.sku || '',
    category_name: category?.category_name || '',
    inventory_mode: variant?.inventory_mode || product?.inventory_mode || '',
    size_id: variant?.size_id || '',
    size_name: size?.size_name || '',
    color_id: variant?.color_id || '',
    color_name: color?.color_name || '',
    hex_code: color?.hex_code || '',
    box_id: isBox ? variant?.box_id || '' : '',
    units_per_box: isBox ? units : null,
    mixed_color_description: isBox ? variant?.mixed_color_description || '' : '',
    box_label: isBox ? `Mix Color Box of ${units} pcs${size ? ` (Size ${size.size_name})` : ''}` : '',
    image: product ? productImages(catalog, product)[0]?.url || '' : '',
  };
}

export function variantOptions(catalog, product, heldByOrder, customer, sample = false) {
  const pcsAllowed = sample || pcsAllowedFor(customer, catalog.settings, product);
  return (catalog.variantsByProduct.get(product.product_id) || [])
    .filter((v) => variantOffered(product, v) && (isBoxVariant(v) ? !sample : pcsAllowed))
    .map((v) => {
      const av = variantAvailability(catalog, v, heldByOrder);
      const d = describeVariant(catalog, product, v);
      return {
        variant_id: v.variant_id,
        inventory_mode: v.inventory_mode,
        color_id: d.color_id,
        color_name: d.color_name,
        hex_code: d.hex_code,
        size_id: d.size_id,
        size_name: d.size_name,
        box_label: d.box_label,
        available: av.available,
        purchasable: av.purchasable,
      };
    })
    .filter((o) => o.purchasable || o.color_name || o.box_label);
}

/**
 * Builds an authoritative quote for a cart / order:
 * re-validates every line against current stock, then prices all valid
 * lines with the price calculator.
 *
 * @param {object} p
 * @param {Array<{variant_id, qty}>} p.items
 * @param {object} p.catalog             buildCatalog() result (fresh for checkout)
 * @param {object} [p.heldByOrder]       inventory variant_id -> pieces already reserved by the order being edited
 * @param {object} [p.customer]          { existing, minimum_order_value } for a verified existing customer
 * @param {object} [p.keep]              admin edit: variant_id -> { qty, unit_mrp, components } the
 *                                       order already has. Up to that qty a line keeps the order's rate and
 *                                       packed pieces, even if the article / box was stopped since.
 * @param {boolean|{minimum_order_value: number}} [p.sample]  Sample section order: loose pieces for
 *                                       everyone at MRP less sample_discount_percent, with its own minimum
 *                                       (an admin edit passes the minimum the order was placed with)
 * @param {boolean} [p.noDiscount]       owner / main admin order without discount: every item at MRP
 */
export function buildQuote({
  items, catalog, heldByOrder = {}, today, customer = null, keep = {}, noDiscount: withoutDiscount = false, sample = false,
}) {
  const existing = customer?.existing === true;
  const isSample = Boolean(sample);
  const noDiscount = withoutDiscount && !isSample; // samples always have the sample discount
  const pcsAllowed = isSample || pcsAllowedFor(customer, catalog.settings);
  // Existing customers get their own (usually zero) minimum. Discounts are unchanged.
  let settings = existing
    ? { ...catalog.settings, minimum_order_value: Number(customer.minimum_order_value) || 0 }
    : catalog.settings;
  if (noDiscount) settings = { ...settings, discount_mode: 'FIXED', default_discount_percent: 0 };
  if (isSample) {
    settings = {
      ...catalog.settings,
      discount_mode: 'FIXED',
      default_discount_percent: Number(catalog.settings.sample_discount_percent) || 0,
      // the owner / main admin never has a minimum order
      minimum_order_value: sample.minimum_order_value
        ?? (customer?.main_admin === true ? 0 : Number(catalog.settings.sample_minimum_order_value) || 0),
    };
  }
  const merged = mergeItems(items);
  const resolved = [];
  for (const [variantId, qty] of merged) {
    const variant = catalog.variantsById.get(variantId) || null;
    const product = variant ? catalog.productsById.get(variant.product_id) || null : null;
    const availability = variantAvailability(catalog, variant, heldByOrder);
    const kept = keep[variantId] || null;
    const keptAll = Boolean(kept) && qty <= kept.qty;
    // new customers: full boxes, loose pieces only where the product allows them
    let issue = variant && !isSample && !isBoxVariant(variant) && !pcsAllowedFor(customer, catalog.settings, product) && availability.purchasable
      ? { code: 'PCS_EXISTING_ONLY', message: PCS_EXISTING_ONLY_MESSAGE, available: 0 }
      : lineIssue(availability, qty);
    if (isSample && variant && isBoxVariant(variant)) issue = { code: 'SAMPLE_PCS_ONLY', message: SAMPLE_PCS_ONLY_MESSAGE, available: 0 };
    if (keptAll) issue = null; // already held by this order
    resolved.push({
      key: variantId,
      variant_id: variantId,
      product_id: product?.product_id || variant?.product_id || '',
      qty,
      product,
      variant,
      available: keptAll ? Math.max(availability.available, kept.qty) : availability.available,
      issue,
      // kept line: its own MRP, unless the admin re-prices the order (unit_mrp null)
      unit_mrp: kept && kept.unit_mrp !== null ? kept.unit_mrp : product && variant ? unitMrpForVariant(product, variant) : 0,
      override_percent: product ? productOverridePercent(product) : null,
      units_per_item: isBoxVariant(variant) ? Number(variant?.units_per_box) || 1 : 1,
      // pieces taken from each inventory row per unit (auto boxes use the colours' loose stock)
      // a mix box takes its extra pieces from the colours with the most stock, for this quantity
      // (an unchanged admin-edit line keeps exactly the pieces it holds)
      stock_components: (keptAll && qty === kept.qty && kept.components)
        || (availability.mix && mixComponents(availability.mix, qty))
        || (keptAll && kept.components) || availability.components || { [variantId]: 1 },
    });
  }

  // Boxes made from loose stock and loose pieces of the same colours share
  // one stock: check what the whole cart needs per inventory row together.
  const need = {};
  for (const l of resolved.filter((x) => !x.issue)) {
    for (const [v, per] of Object.entries(l.stock_components)) need[v] = (need[v] || 0) + Math.round(l.qty * per);
  }
  const short = new Set(Object.entries(need).filter(([v, n]) => {
    const inv = catalog.inventoryByVariant.get(v);
    const supply = (inv && inv.status !== INVENTORY_STATUS.OUT_OF_STOCK ? availableOf(inv) : 0) + (Number(heldByOrder[v]) || 0);
    return n > supply;
  }).map(([v]) => v));
  if (short.size) {
    for (const l of resolved) {
      if (!l.issue && Object.keys(l.stock_components).some((v) => short.has(v))) {
        l.issue = { code: ISSUE.INSUFFICIENT_STOCK, message: 'Not enough stock for these boxes and loose pieces together. Please reduce the quantity.', available: l.available };
      }
    }
  }

  const valid = resolved.filter((l) => !l.issue);
  const pricing = calculatePricing({
    lines: valid.map(({
      key, qty, unit_mrp, override_percent, units_per_item,
    }) => ({
      key, qty, unit_mrp, override_percent: isSample ? null : noDiscount ? 0 : override_percent, units_per_item,
    })),
    settings,
    slabs: catalog.slabs,
    today,
  });
  const priceByKey = new Map(pricing.lines.map((l) => [l.key, l]));

  const lines = resolved.map((l) => {
    const price = priceByKey.get(l.key);
    return {
      key: l.key,
      variant_id: l.variant_id,
      product_id: l.product_id,
      qty: l.qty,
      stock_components: l.stock_components,
      ...describeVariant(catalog, l.product, l.variant),
      available: l.available,
      issue: l.issue,
      unit_mrp: l.unit_mrp,
      discount_percent: price?.discount_percent ?? null,
      discount_source: price?.discount_source ?? null,
      unit_price: price?.unit_price ?? null,
      line_mrp: price?.line_mrp ?? null,
      line_total: price?.line_total ?? null,
      line_discount: price?.line_discount ?? null,
      pieces: price?.pieces ?? l.qty * l.units_per_item,
    };
  });

  const variant_options = {};
  for (const l of resolved) {
    if (l.product && !variant_options[l.product.product_id]) {
      variant_options[l.product.product_id] = variantOptions(catalog, l.product, heldByOrder, customer, isSample);
    }
  }

  const hasIssues = resolved.some((l) => l.issue);
  const messages = buildPricingMessages(pricing);
  if (hasIssues) {
    messages.unshift({ type: 'error', code: 'STOCK_ISSUES', text: 'Some items are unavailable or exceed available stock. Please review the highlighted items.' });
  }
  if (resolved.some((l) => l.issue?.code === 'PCS_EXISTING_ONLY')) {
    messages.unshift({ type: 'warning', code: 'PCS_EXISTING_ONLY', text: PCS_EXISTING_ONLY_MESSAGE });
  }
  const waived = (existing || isSample) && pricing.minimum_order_value === 0;
  if (isSample && valid.length) {
    messages.push({ type: 'success', code: 'SAMPLE_ORDER', text: `Sample order: ${settings.default_discount_percent}% off MRP on every item.` });
  } else if (existing && valid.length) {
    messages.push({
      type: 'success',
      code: 'EXISTING_CUSTOMER',
      text: waived ? 'Existing customer verified - no minimum order value applies to you.' : `Existing customer verified - your minimum order is ₹${Number(pricing.minimum_order_value).toLocaleString('en-IN')}.`,
    });
  }
  const { lines: _priced, ...totals } = pricing;
  // what "less packing charges" would take off (boxes count their pieces)
  const packing = packingCharges(catalog, valid.map((l) => ({ product: l.product, pieces: l.qty * l.units_per_item })));
  return {
    ...totals,
    lines,
    packing_charges: packing.amount,
    packing_breakdown: packing.breakdown,
    // the sample price is already fixed: no packing charges to take off
    packing_choice: !isSample && catalog.settings.packing_choice_enabled !== false && packing.amount > 0,
    gst_percent: Number(catalog.settings.gst_percent) || 0,
    variant_options,
    customer_type: existing ? 'EXISTING' : 'NEW',
    pcs_allowed: pcsAllowed,
    minimum_order_waived: waived,
    // owner / main admin: may tick "Give discount" (unticked = MRP)
    discount_choice: !isSample && customer?.main_admin === true,
    sample: isSample,
    no_discount: noDiscount,
    standard_minimum_order_value: Number(catalog.settings.minimum_order_value) || 0,
    has_issues: hasIssues,
    can_checkout: valid.length > 0 && !hasIssues && pricing.minimum_order_met,
    messages,
  };
}
