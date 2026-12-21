// Last size of every bra, set and panty (the owner's list of 21-12-2026).
//  * bras, sets and panties end at size 40 ...
//  * ... unless the article is in the owner's list: it ends at the size
//    written there (46 when no number was written)
//  * free size articles and every other kind of article are not touched
//  * the start size never changes; a default end never ADDS sizes
// Sizes that go are set inactive by bulkSetSizes (never deleted): their stock
// rows stay in the sheet. Sizes that are added start with 0 stock. Men's letter
// sizes count as 32 (S) ... 44 (4XL).
import { sheetsService } from './sheetsService.js';
import { buildCatalog } from './catalogService.js';
import { bulkSetSizes } from './productService.js';
import { CATALOG_SHEETS } from '../config/schema.js';
import { RECORD_STATUS } from '../config/constants.js';
import { nowIso } from '../utils/dates.js';
import { COMMERCE_LOCK, withLock } from '../utils/lockManager.js';

export const DEFAULT_END = 40;

// SKU -> last size (owner's list)
export const SIZE_ENDS = Object.freeze({
  // Saroj DX and Sarita C-Cup: 50 (the owner corrected the first list, which had them at 46)
  6139: 50, 7707: 50,
  // bras and sets
  '7192-AASHIMA': 44, 8019: 44, 7115: 44, 1130: 44, '1118-KALYANI': 44, 1110: 56, 8006: 44, 8021: 44, ROSSY: 44, 5144: 44,
  8010: 44, 8004: 44, 7409: 44, 7194: 44, '7194-JOY-SPORTS': 44, 7195: 44, 7190: 44, 7620: 48, 1125: 44, 1127: 44, 1128: 44,
  1116: 44, 1126: 44, 1113: 44, 7711: 44, '1118-ZUDIO': 44, 1119: 44,
  // panties
  BLOOMER: 44, '9052-ALICE-PANTY': 46, 9056: 42, 9022: 42,
  // men
  'BOSS-MM': 44, BASIC: 44, CELLO: 44, 'RAMBO-DESIGN': 44, 'RAMBO-PARKER': 44, 'RAMBO-PLAIN': 44,
});

// price of the sizes that are added (MRP + this), same steps as the live articles
export const NEW_SIZE_PLUS = Object.freeze({
  7620: { 46: 12, 48: 12 }, // bra: 42-44 +6, then +6 for every step as Sarita
  CELLO: { XXXL: 40, '4XL': 40 }, // gents underwear rule
  1119: { 42: 6, 44: 6 }, // bra rule
  // Sarita: the owner's own steps (46-48 +12, 50 +18); only fills a size whose price is blank, so it
  // matters only when sizes 48 and 50 had been cut and come back
  7707: { 46: 12, 48: 12, 50: 18 },
});

const BRA = new Set(['padded-bra', 'sports-bra', 't-shirt-bra', 'everyday-bra', 'cotton-collection', 'print-collection']);
const MEN_NUM = { S: 32, M: 34, L: 36, XL: 38, XXL: 40, XXXL: 42, '4XL': 44 };
const sizeNum = (name) => {
  const s = String(name || '').trim().toUpperCase();
  if (s in MEN_NUM) return MEN_NUM[s];
  return /^\d{2}$/.test(s) ? Number(s) : null;
};
const isLetter = (name) => String(name || '').trim().toUpperCase() in MEN_NUM;
const splitIds = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

/** What would change: [{ product, size_ids, drop: [names], add: [names], end }] (no writes). */
export function planSizeEnds(catalog) {
  const plan = [];
  for (const p of catalog.products) {
    if (p.status === RECORD_STATUS.ARCHIVED) continue;
    const slug = catalog.categoriesById.get(p.category_id)?.slug;
    const sku = String(p.sku || '').trim().toUpperCase();
    const named = sku in SIZE_ENDS;
    const kind = BRA.has(slug) || slug === 'lingerie-set' || slug === 'everyday-panty';
    if (!named && !kind) continue;
    const end = named ? SIZE_ENDS[sku] : DEFAULT_END;
    const current = splitIds(p.size_ids).map((id) => catalog.sizesById.get(id)).filter(Boolean);
    const numbered = current.filter((s) => sizeNum(s.size_name) !== null);
    if (!numbered.length) continue; // free size / 80-90 ...: as it is
    const letters = numbered.some((s) => isLetter(s.size_name));
    const keep = current.filter((s) => sizeNum(s.size_name) === null || sizeNum(s.size_name) <= end);
    const drop = current.filter((s) => !keep.includes(s));
    const maxNow = Math.max(...numbered.map((s) => sizeNum(s.size_name)));
    const add = named && end > maxNow
      ? catalog.sizes.filter((s) => isLetter(s.size_name) === letters && sizeNum(s.size_name) !== null && sizeNum(s.size_name) > maxNow && sizeNum(s.size_name) <= end)
      : [];
    if (!drop.length && !add.length) continue;
    const ids = [...keep, ...add].map((s) => s.size_id);
    if (!ids.length) continue;
    plan.push({
      product: p, sku, end, drop: drop.map((s) => s.size_name), add: add.map((s) => s.size_name), size_ids: ids,
    });
  }
  return plan;
}

export async function applySizeEnds({ admin = { admin_id: 'SYSTEM' }, ip = '' } = {}) {
  const catalog = buildCatalog(await sheetsService.readMany(CATALOG_SHEETS, { fresh: true }));
  const plan = planSizeEnds(catalog);
  const result = { updated: [], skipped: [], priced: [] };
  // products with the same new sizes go in one bulk call
  const groups = new Map();
  for (const item of plan) {
    const key = item.size_ids.join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const [key, items] of groups) {
    const res = await bulkSetSizes({ product_ids: items.map((i) => i.product.product_id), size_ids: key.split(','), mode: 'replace' }, { admin, ip });
    result.updated.push(...res.updated);
    result.skipped.push(...res.skipped.map((s) => s.reason || s.sku));
  }
  // price of the sizes that were added (pieces and boxes of that size)
  const fresh = buildCatalog(await sheetsService.readMany(CATALOG_SHEETS, { fresh: true }));
  const now = nowIso();
  const ops = [];
  for (const [sku, plus] of Object.entries(NEW_SIZE_PLUS)) {
    const p = fresh.products.find((x) => String(x.sku).trim().toUpperCase() === sku.toUpperCase());
    if (!p) continue;
    for (const v of fresh.variantsByProduct.get(p.product_id) || []) {
      const name = fresh.sizesById.get(v.size_id)?.size_name;
      if (v.status !== RECORD_STATUS.ACTIVE || !(name in plus) || Number(v.variant_mrp) > 0) continue;
      ops.push({ op: 'update', sheet: 'Product_Variants', id: v.variant_id, patch: { variant_mrp: Number(p.mrp) + plus[name], updated_at: now } });
      result.priced.push(`${sku} ${name}`);
    }
  }
  if (ops.length) await withLock(COMMERCE_LOCK, () => sheetsService.commit(ops));
  return { ...result, plan };
}
