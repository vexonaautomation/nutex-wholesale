// Schema migration registry.
//
// The declarative schema (config/schema.js) is reconciled additively on
// every start. Entries here record schema versions and may run extra
// ADDITIVE steps. A migration's `up()` must NEVER delete rows, clear sheets,
// replace data, regenerate IDs or overwrite business values.
//
// Example for a future v2 (after adding a column at the END of a sheet's
// column list in config/schema.js and setting SCHEMA_VERSION = 2):
//
//   {
//     version: 2,
//     description: 'Add hsn_code column to Products',
//     // optional: fill a NEW column for rows where it is still blank
//     async up({ sheets }) {
//       const rows = await sheets.read('Products', { fresh: true });
//       const ops = rows.filter((r) => !r.hsn_code)
//         .map((r) => ({ op: 'update', sheet: 'Products', id: r.product_id, patch: { hsn_code: '6212' } }));
//       if (ops.length) await sheets.commit(ops);
//     },
//   },

export const MIGRATIONS = [
  {
    version: 1,
    description: 'Initial Nutex wholesale schema (16 sheets + Order_Status_History)',
  },
  {
    // Additive only: new Existing_Customers sheet, Orders.customer_type_snapshot
    // column and the existing_customer_minimum_order_value setting are created
    // by the declarative schema/settings reconciliation. Old orders keep a
    // blank customer_type_snapshot (treated as NEW).
    version: 2,
    description: 'Existing customers list (minimum order exemption)',
  },
  {
    // Additive only: Existing_Customers.alternate_mobiles, Customers.alternate_mobile,
    // Orders.alternate_mobile_snapshot. Old rows keep these blank.
    version: 3,
    description: 'Alternate mobile numbers for customers',
  },
  {
    // Additive only: Product_Variants.variant_mrp (size-wise MRP) and the
    // size_chart_file_id setting. Old variants keep variant_mrp blank, which
    // means "use the product MRP" - prices of existing products do not change.
    version: 4,
    description: 'Size-wise MRP and size chart',
  },
  {
    // Additive only: Products.sell_mode + Products.units_per_box and the
    // pcs_for_existing_customers_only / auto_existing_after_first_order
    // settings. Old products keep sell_mode blank = derived from their
    // inventory_mode (COLOR_WISE -> PCS, BOX_WISE -> BOX), so nothing changes
    // for them until an admin edits the product.
    version: 5,
    description: 'Box / pieces selling per product',
  },
  {
    // Additive only: Products.pcs_for_new_customers. Blank = FALSE: new
    // customers buy full boxes; existing customers always choose box or pieces.
    version: 6,
    description: 'Loose pieces for new customers per product',
  },
  {
    // Additive only: Order_Items.stock_components. Old order lines keep it
    // blank = they used their own variant's stock, exactly as before.
    version: 7,
    description: 'Boxes packed from loose colour stock',
  },
  {
    // Additive only: Orders.payment_mode_snapshot + online_payment_enabled
    // setting (default ON). Older orders keep it blank = ONLINE, unchanged.
    version: 8,
    description: 'Online payment on/off (thank-you page, team confirms orders)',
  },
  {
    // Additive only: Orders.packing_deduction. Older orders keep it blank = 0.
    version: 9,
    description: 'Less: packing charges (admin deduction per order)',
  },
  {
    // Additive only: Products.box_extra_color. Blank = the extra pieces of a
    // mix box are Black when the product has Black, else the most stock.
    version: 10,
    description: 'Mix box extra colour per product (default Black)',
  },
  {
    // Additive only: Orders.placed_by_mobile + admin_order_mobiles setting
    // (blank = no admin numbers). Older orders keep it blank.
    version: 11,
    description: 'Admin numbers order for customers (bill shows the customer number)',
  },
  {
    // Additive only: Categories.packing_charge, Orders.less_packing and the
    // packing_choice_enabled + gst_percent settings. Older rows stay blank
    // (= automatic rate / customer did not choose).
    version: 12,
    description: 'Customer can choose to less packing charges; prices include GST',
  },
  {
    // Additive only: Existing_Customers.address / state / pincode (blank for
    // older rows) - bulk upload with address, admin-number checkout fills them.
    version: 13,
    description: 'Existing customers: address, state, pincode',
  },
  {
    // Additive only: Products.collections (blank for every existing article).
    version: 14,
    description: 'Product collections (Online Collection page)',
  },
  {
    // Additive only: fills the blank Products.collections cell of every
    // article printed in the ONLINE COLLECTION catalogue (catalog-import/
    // catalog.json, matched by SKU) so the /online page is ready right after
    // the deploy. Runs once and never overwrites a filled cell - an admin can
    // still take an article off the Online page later.
    version: 15,
    description: 'Online Collection: show the catalogue articles',
    async up({ sheets, logger }) {
      const { loadCatalogFile } = await import('../services/catalogImportService.js');
      let catalog;
      try {
        ({ catalog } = await loadCatalogFile());
      } catch (err) {
        logger.warn(`Migration v15: catalogue not readable, no article tagged (${err.message})`);
        return;
      }
      const online = new Set(catalog.products.filter((p) => p.collections.includes('online')).map((p) => p.sku));
      const rows = await sheets.read('Products', { fresh: true });
      const ops = rows
        .filter((r) => !String(r.collections || '').trim() && online.has(String(r.sku || '').trim().toUpperCase()))
        .map((r) => ({ op: 'update', sheet: 'Products', id: r.product_id, patch: { collections: 'online' } }));
      if (ops.length) await sheets.commit(ops);
      logger.info(`Migration v15: ${ops.length} articles added to the Online Collection`);
    },
  },
  {
    // "Sell in" Box / Pcs per article (Products.sell_mode BOX = box only is
    // now offered in the admin). The owner asked for Sanjana Set (1007) and
    // the Sanjana bra (1005) to be sold in loose pieces only: done once here,
    // with the same safe bulk action the admin uses (box variants are set
    // inactive, never deleted; pieces stock untouched). Only while they are
    // still "Box + Pcs"; the admin can tick Box again any time.
    version: 16,
    description: 'Sell in Box / Pcs per article; Sanjana Set + Sanjana bra pcs only',
    async up({ sheets, logger }) {
      const { bulkSetSelling } = await import('../services/productService.js');
      const rows = await sheets.read('Products', { fresh: true });
      const ids = rows
        .filter((r) => ['1007', '1005'].includes(String(r.sku || '').trim()) && /sanjana/i.test(String(r.product_name || ''))
          && String(r.sell_mode || '').toUpperCase() === 'BOTH')
        .map((r) => r.product_id);
      if (!ids.length) return;
      const res = await bulkSetSelling({ product_ids: ids, sell_mode: 'PCS', units_per_box: null, via: 'owner request: pcs only' }, { admin: { admin_id: 'SYSTEM' }, ip: '' });
      logger.info(`Migration v16: pcs only for ${res.updated.join(', ') || 'none'}${res.skipped.length ? ` (skipped: ${res.skipped.map((s) => s.reason).join('; ')})` : ''}`);
    },
  },
  {
    // Additive only: Admin_Users.mobile + Admin_Users.permissions (blank for
    // existing admins = unchanged, full access). New role SUB_ADMIN.
    version: 17,
    description: 'Sub admins: mobile number + permissions',
  },
  {
    // Additive only: Orders.aadhaar_last4 (blank for older orders). The bill
    // shows business + customer name, full address, GSTIN or Aadhaar, Made by.
    version: 18,
    description: 'Bill: party details, Aadhaar (last 4 digits) when no GST, made by',
  },
  {
    // The owner's size-wise MRP rule, applied once to every article (bras
    // 42-44 +6 - not sets; panties 40 +12, 42-44 +24, 46 +36; vests XL-XXL +16;
    // underwear XL-2XL +20, 3XL-4XL +40). Only Product_Variants.variant_mrp of
    // those sizes is written; articles that already have their own size-wise
    // MRP are left as they are. Box prices follow automatically.
    version: 19,
    description: 'Size-wise MRP rule for bras, panties, vests and underwear (not sets)',
    async up({ logger }) {
      const { applySizeMrpRules } = await import('../services/sizeMrpRuleService.js');
      const res = await applySizeMrpRules({}, { admin: { admin_id: 'SYSTEM' }, ip: '' });
      logger.info(`Migration v19: size-wise MRP set for ${res.updated.length} article(s); skipped ${res.skipped.length} (${res.skipped.map((s) => s.sku).join(', ')})`);
    },
  },
  {
    // Additive only: new Packers sheet; Orders.packer_id / packer_name /
    // packing_assigned_at / packing_slip_sent_at (blank for older orders).
    version: 20,
    description: 'Packing team: packer per order + packing slip (no amounts) on WhatsApp',
  },
  {
    // The owner's decision: verified existing customers have a minimum order
    // of Rs 1,000 (was 0 = no minimum). Set once on deploy; the owner changes
    // it any time in Settings or on the Existing Customers page. A customer's
    // own minimum in the Existing_Customers sheet still wins.
    version: 21,
    description: 'Minimum order for existing customers: Rs 1,000',
    async up({ logger }) {
      const { updateSettings } = await import('../services/settingsService.js');
      await updateSettings({ existing_customer_minimum_order_value: 1000 }, { admin: { admin_id: 'SYSTEM' }, ip: '' });
      logger.info('Migration v21: minimum order for existing customers set to 1000');
    },
  },
  {
    // Dates in the sheet become real date-times (21/10/2026 15:45:08) instead
    // of ISO text, and order numbers become digits only (202610150001 instead
    // of NX-20261015-0001). Only those cells are rewritten - same value, new
    // form. Old order numbers keep working when a customer types them.
    version: 22,
    description: 'Real date-time cells in the sheet; order numbers digits only',
    async up({ sheets, logger }) {
      const changed = await sheets.upgradeLegacyCells();
      logger.info('Migration v22: dates / order numbers converted', changed);
    },
  },
  {
    // New Orders columns BD..BG for the team. Filled for every order already
    // in the sheet (only blank cells): doer (Ramesh existing / Mayank
    // inbound), bill link, packing person (= packer chosen before), customer type.
    version: 23,
    description: 'Orders: doer, bill link, packing person, customer type',
    // baseUrl: the site address for the links (default FRONTEND_URL / Render's own URL)
    async up({ sheets, logger, baseUrl }) {
      const { orderSheetColumns } = await import('../services/orderSheetColumns.js');
      const { getSettings } = await import('../services/settingsService.js');
      const settings = await getSettings({ fresh: true });
      const data = await sheets.readMany(['Orders', 'Existing_Customers'], { fresh: true });
      const ops = [];
      for (const o of data.Orders) {
        const cols = orderSheetColumns(o, { existingRows: data.Existing_Customers, settings, baseUrl });
        const patch = {};
        for (const [k, v] of Object.entries(cols)) if (!o[k] && v) patch[k] = v;
        if (!o.packing_person && o.packer_name) patch.packing_person = o.packer_name;
        if (Object.keys(patch).length) ops.push({ op: 'update', sheet: 'Orders', id: o.order_id, patch });
      }
      for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
      logger.info(`Migration v23: ${ops.length} order(s) filled (doer, bill link, packing person, customer type)`);
    },
  },
  {
    // The new Cancelled_Orders sheet is created by the schema. Orders already
    // cancelled move there now (the whole row, in one atomic step each batch);
    // from now on every order that gets cancelled moves there by itself.
    version: 24,
    description: 'Cancelled orders move to the Cancelled_Orders sheet',
    async up({ sheets, logger }) {
      const orders = await sheets.read('Orders', { fresh: true });
      const ids = orders.filter((o) => o._sheet === 'Orders' && o.order_status === 'CANCELLED').map((o) => o.order_id);
      for (let i = 0; i < ids.length; i += 25) {
        await sheets.commit(ids.slice(i, i + 25).map((id) => ({ op: 'update', sheet: 'Orders', id, patch: { order_status: 'CANCELLED' } })));
      }
      logger.info(`Migration v24: ${ids.length} cancelled order(s) moved to Cancelled_Orders`);
    },
  },
  {
    // New sheet Order_Items_Summary (created by the schema): the active items
    // of live orders in pieces like the IMS, with bill number and party.
    // Filled now for every order already in the sheets (rows not there yet only).
    version: 25,
    description: 'Order_Items_Summary: items in pieces with bill number and party',
    async up({ sheets, logger }) {
      const { summaryRow, SUMMARY_SHEET } = await import('../services/itemSummaryService.js');
      const data = await sheets.readMany(['Orders', 'Order_Items', SUMMARY_SHEET], { fresh: true });
      const orders = new Map(data.Orders.map((o) => [o.order_id, o]));
      const have = new Set(data[SUMMARY_SHEET].map((r) => r.order_item_id));
      const rows = [];
      for (const item of data.Order_Items) {
        const order = orders.get(item.order_id);
        if (!order || have.has(item.order_item_id)) continue;
        if ((item.status || 'ACTIVE') !== 'ACTIVE' || order.order_status === 'CANCELLED') continue;
        rows.push(summaryRow(order, item));
      }
      for (let i = 0; i < rows.length; i += 500) await sheets.commit([{ op: 'append', sheet: SUMMARY_SHEET, rows: rows.slice(i, i + 500) }]);
      logger.info(`Migration v25: ${rows.length} order item(s) written to ${SUMMARY_SHEET}`);
    },
  },
  {
    // Order_Items_Summary only for HANDED OVER orders, with the new
    // handover_date column: rows of orders not handed over yet are taken out
    // (they come back when the order is handed over); handed-over orders get
    // their rows and handover date. Order_Items is not touched.
    version: 26,
    description: 'Order_Items_Summary: only handed-over orders, with handover date',
    async up({ sheets, logger }) {
      const { summaryRow, SUMMARY_SHEET } = await import('../services/itemSummaryService.js');
      const data = await sheets.readMany(['Orders', 'Order_Items', SUMMARY_SHEET], { fresh: true });
      const orders = new Map(data.Orders.map((o) => [o.order_id, o]));
      const handedOver = (o) => o && o.order_status === 'COMPLETED';
      const ops = [];
      const have = new Set();
      for (const r of data[SUMMARY_SHEET]) {
        const o = orders.get(r.order_id);
        if (!handedOver(o)) ops.push({ op: 'remove', sheet: SUMMARY_SHEET, id: r.order_item_id, optional: true });
        else {
          have.add(r.order_item_id);
          if (!r.handover_date && o.completed_at) ops.push({ op: 'update', sheet: SUMMARY_SHEET, id: r.order_item_id, patch: { handover_date: o.completed_at } });
        }
      }
      const rows = data.Order_Items
        .filter((i) => (i.status || 'ACTIVE') === 'ACTIVE' && handedOver(orders.get(i.order_id)) && !have.has(i.order_item_id))
        .map((i) => summaryRow(orders.get(i.order_id), i));
      for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
      for (let i = 0; i < rows.length; i += 500) await sheets.commit([{ op: 'append', sheet: SUMMARY_SHEET, rows: rows.slice(i, i + 500) }]);
      logger.info(`Migration v26: ${ops.length} summary change(s), ${rows.length} row(s) added for handed-over orders`);
    },
  },
  {
    // New sheet GBNutex (sales register) and Products.cost_price, both made by
    // the schema. Orders handed over before v27 are written now (once).
    version: 27,
    description: 'GBNutex sales register for handed-over orders; Products.cost_price',
    async up({ sheets, logger }) {
      const { gbNutexRows, GB_SHEET } = await import('../services/gbNutexService.js');
      const data = await sheets.readMany(['Orders', 'Order_Items', 'Products', 'Categories', GB_SHEET], { fresh: true });
      const done = new Set(data[GB_SHEET].map((r) => String(r.BILL)));
      const ctx = {
        products: new Map(data.Products.map((p) => [p.product_id, p])),
        categories: new Map(data.Categories.map((x) => [x.category_id, x])),
      };
      const rows = data.Orders
        .filter((o) => o.order_status === 'COMPLETED' && !done.has(String(o.order_number)))
        .sort((a, b) => (a.completed_at > b.completed_at ? 1 : -1))
        .flatMap((o) => gbNutexRows(o, data.Order_Items.filter((i) => i.order_id === o.order_id && (i.status || 'ACTIVE') === 'ACTIVE'), ctx));
      for (let i = 0; i < rows.length; i += 500) await sheets.commit([{ op: 'append', sheet: GB_SHEET, rows: rows.slice(i, i + 500) }]);
      logger.info(`Migration v27: ${rows.length} GBNutex row(s) for handed-over orders`);
    },
  },
  {
    // GBNutex MODE from the order: packing charges taken off = Online, sent
    // with the boxes = Offline. Only blank MODE cells are filled.
    version: 28,
    description: 'GBNutex: MODE Online (less packing) / Offline (with boxes)',
    async up({ sheets, logger }) {
      const { gbMode, GB_SHEET } = await import('../services/gbNutexService.js');
      const orders = await sheets.read('Orders', { fresh: true });
      const byBill = new Map(orders.map((o) => [String(o.order_number), o]));
      const filled = await sheets.fillBlanks(GB_SHEET, 'MODE', (r) => {
        const o = byBill.get(String(r.BILL));
        return o ? gbMode(o) : '';
      });
      logger.info(`Migration v28: MODE filled on ${filled} GBNutex row(s)`);
    },
  },
  {
    // Orders.total_pcs / total_boxes (pieces as on the packing slip; a box
    // counts its pieces) for every order already in the sheet (blank only).
    version: 29,
    description: 'Orders: total pieces and boxes',
    async up({ sheets, logger }) {
      const { pcsColumns } = await import('../utils/itemPcs.js');
      const data = await sheets.readMany(['Orders', 'Order_Items'], { fresh: true });
      const ops = [];
      for (const o of data.Orders) {
        if (o.total_pcs !== null && o.total_pcs !== '' && o.total_pcs !== undefined) continue;
        const items = data.Order_Items.filter((i) => i.order_id === o.order_id && (i.status || 'ACTIVE') === 'ACTIVE');
        ops.push({
          op: 'update', sheet: 'Orders', id: o.order_id,
          patch: {
            total_pcs: items.reduce((s, i) => s + pcsColumns(i).qty_pcs, 0),
            total_boxes: items.reduce((s, i) => s + (pcsColumns(i).boxes || 0), 0),
          },
        });
      }
      for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
      logger.info(`Migration v29: pieces / boxes filled for ${ops.length} order(s)`);
    },
  },
  {
    // Order_Items_Summary holds every order again, not only handed-over ones:
    // active items of all orders not cancelled are added, rows of cancelled
    // orders and of replaced items leave. Order_Items is not touched.
    version: 30,
    description: 'Order_Items_Summary: all orders; cancelled orders leave',
    async up({ sheets, logger }) {
      const { summaryRow, SUMMARY_SHEET } = await import('../services/itemSummaryService.js');
      const data = await sheets.readMany(['Orders', 'Order_Items', SUMMARY_SHEET], { fresh: true });
      const orders = new Map(data.Orders.map((o) => [o.order_id, o]));
      const belongs = (i) => (i.status || 'ACTIVE') === 'ACTIVE' && orders.has(i.order_id) && orders.get(i.order_id).order_status !== 'CANCELLED';
      const wanted = new Map(data.Order_Items.filter(belongs).map((i) => [i.order_item_id, i]));
      const have = new Set(data[SUMMARY_SHEET].map((r) => r.order_item_id));
      const ops = data[SUMMARY_SHEET].filter((r) => !wanted.has(r.order_item_id))
        .map((r) => ({ op: 'remove', sheet: SUMMARY_SHEET, id: r.order_item_id, optional: true }));
      const rows = [...wanted.values()].filter((i) => !have.has(i.order_item_id)).map((i) => summaryRow(orders.get(i.order_id), i));
      for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
      for (let i = 0; i < rows.length; i += 500) await sheets.commit([{ op: 'append', sheet: SUMMARY_SHEET, rows: rows.slice(i, i + 500) }]);
      logger.info(`Migration v30: ${rows.length} row(s) added to ${SUMMARY_SHEET}, ${ops.length} removed`);
    },
  },
  {
    // Additive only: new Sales_Returns and Sales_Return_Items sheets.
    version: 31,
    description: 'Sales returns with credit notes',
  },
  {
    // The owner's catalogues of 10-11-2026 (online + all products), checked
    // page by page against the site. Additive:
    //  * the 5 articles missing on the site are created from catalog-import/
    //    catalog.json (image, sizes, colours, size-wise MRP, box, starting
    //    stock); existing SKUs are skipped, as in every catalogue import
    //  * Valentine Set (7110V) joins the Online Collection
    //  * new MRP of Madhu 8006 (124), Sunita 8004 (109), Rupali 5144 (109) -
    //    only while the article still has the old MRP; the size extras (+6
    //    for 42-44) move with it, box prices follow
    version: 32,
    description: 'Catalogue 10-11-2026: 5 new articles, Valentine Set online, 3 new MRPs',
    async up({ sheets, logger }) {
      const { startCatalogImport } = await import('../services/catalogImportService.js');
      const { collectionsOf, joinCollections } = await import('../utils/collections.js');
      const { auditOp } = await import('../services/auditService.js');
      const system = { admin_id: 'SYSTEM', name: 'System' };
      // a new, empty site gets the whole catalogue from Admin > Catalogue Import
      if (!(await sheets.read('Products', { fresh: true })).length) return;
      try {
        const job = await startCatalogImport({ admin: system, skus: CATALOGUE_2026_11.new_skus, wait: true });
        logger.info(`Migration v32: ${job.created} article(s) created, ${job.skipped} already there${job.errors.length ? `; problems: ${job.errors.join('; ')}` : ''}`);
      } catch (err) {
        // the rest still runs; Admin > Catalogue Import adds what is missing
        logger.error(`Migration v32: new articles not imported (${err.message})`);
      }

      const data = await sheets.readMany(['Products', 'Product_Variants'], { fresh: true });
      const now = new Date().toISOString();
      const ops = [];
      const done = [];
      for (const p of data.Products) {
        const sku = String(p.sku || '').trim().toUpperCase();
        if (CATALOGUE_2026_11.online.includes(sku) && !collectionsOf(p).includes('online')) {
          ops.push({ op: 'update', sheet: 'Products', id: p.product_id, patch: { collections: joinCollections([...collectionsOf(p), 'online']), updated_at: now, updated_by: 'SYSTEM' } });
          done.push(`${sku} online`);
        }
        const price = CATALOGUE_2026_11.mrp[sku];
        if (price && Number(p.mrp) === price.old) {
          const delta = price.new - price.old;
          ops.push({ op: 'update', sheet: 'Products', id: p.product_id, patch: { mrp: price.new, updated_at: now, updated_by: 'SYSTEM' } });
          for (const v of data.Product_Variants.filter((x) => x.product_id === p.product_id && Number(x.variant_mrp) > 0)) {
            ops.push({ op: 'update', sheet: 'Product_Variants', id: v.variant_id, patch: { variant_mrp: Number(v.variant_mrp) + delta, updated_at: now } });
          }
          done.push(`${sku} MRP ${price.old} -> ${price.new}`);
        }
      }
      if (!ops.length) return;
      ops.push(auditOp({
        admin: system, ip: '', action: 'PRODUCT_UPDATED', entity_type: 'Product', entity_id: 'catalogue-2026-11', new_value: { changes: done },
      }));
      await sheets.commit(ops);
      logger.info(`Migration v32: ${done.join(', ')}`);
    },
  },
  {
    // Additive only: Orders.no_discount (blank for older orders = normal discount).
    version: 33,
    description: 'Owner / main admin orders: discount optional, no minimum order',
  },
  {
    // The site moved to a new Render service, so the bill links in the Orders
    // sheet (old *.onrender.com address) no longer opened. Every order gets
    // a fresh bill link on the site's own domain (b2b.nutex.in), signed with
    // the secret of this service.
    version: 34,
    description: 'Orders: bill links on b2b.nutex.in',
    async up({ sheets, logger, baseUrl }) {
      const { billLink } = await import('../services/orderSheetColumns.js');
      const orders = await sheets.read('Orders', { fresh: true });
      const ops = [];
      for (const o of orders) {
        const link = billLink(o.order_id, baseUrl);
        if (link && link !== o.bill_link) ops.push({ op: 'update', sheet: 'Orders', id: o.order_id, patch: { bill_link: link } });
      }
      for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
      logger.info(`Migration v34: ${ops.length} bill link(s) now on ${baseUrl || 'the site domain'}`);
    },
  },
  {
    // Additive only: Orders.country_snapshot, Customers.country (blank = India).
    version: 35,
    description: 'Orders from abroad: country of the address',
  },
  {
    // New last columns of Order_Items_Summary: Existing Customer when the
    // order's mobile (or alternate number) is in the Existing_Customers sheet,
    // else Calling Customer; then the doer of the order (as in Orders).
    // Filled now for every row already there.
    version: 36,
    description: 'Order_Items_Summary: Existing / Calling Customer, doer',
    up: (ctx) => fillSummaryCustomerType(ctx, 36),
  },
  {
    // v36 matched every order against TODAY's Existing_Customers list, so a
    // customer's first order (placed while still new) showed Existing
    // Customer. Now: Existing only when the customer was in the list when the
    // order was placed (added_at not after the order), else Calling Customer.
    version: 37,
    description: 'Order_Items_Summary: first order of a new customer = Calling Customer',
    up: (ctx) => fillSummaryCustomerType(ctx, 37),
  },
  {
    // The owner's decision (27-11-2026): Mayank handles every order. Settings
    // doer for existing customers becomes Mayank, and every order with doer
    // Ramesh (Orders, Cancelled_Orders, Order_Items_Summary) moves to Mayank.
    // The owner can change the Settings name again any time.
    version: 38,
    description: 'Doer: every order to Mayank',
    async up({ sheets, logger }) {
      const FROM = 'ramesh';
      const TO = 'Mayank';
      const { updateSettings } = await import('../services/settingsService.js');
      const { SUMMARY_SHEET } = await import('../services/itemSummaryService.js');
      await updateSettings({ doer_existing_customer: TO }, { admin: { admin_id: 'SYSTEM' }, ip: '' });
      const data = await sheets.readMany(['Orders', SUMMARY_SHEET], { fresh: true });
      const isFrom = (r) => String(r.doer || '').trim().toLowerCase() === FROM;
      const ops = [
        ...data.Orders.filter(isFrom).map((o) => ({ op: 'update', sheet: 'Orders', id: o.order_id, patch: { doer: TO } })),
        ...data[SUMMARY_SHEET].filter(isFrom).map((r) => ({ op: 'update', sheet: SUMMARY_SHEET, id: r.order_item_id, patch: { doer: TO } })),
      ];
      for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
      logger.info(`Migration v38: doer Ramesh -> Mayank on ${ops.length} row(s); Settings doer for existing customers = Mayank`);
    },
  },
  {
    // Additive only: Sales_Return_Items.variant_id ... not_given (item-wise
    // credit notes; blank on older rows, which keep their order item).
    version: 39,
    description: 'Item-wise credit notes: party, item search, Not given overwrite',
  },
  {
    // Ford Panty had no photo: it gets the one from the owner's catalogue of
    // 10-11-2026. (Rupali, Sunita, Madhu and KC Bra keep their photos and
    // MRPs - the owner's decision of 18-12-2026, see v41.)
    version: 40,
    description: 'Ford Panty photo',
    up: (ctx) => replaceProductPhotos(ctx, 40, PHOTOS_2026_11_27),
  },
  {
    // Undo, where it already ran, the photo change of the first v40 for
    // Rupali, Sunita, Madhu and KC Bra: the photo it added is switched off and
    // the main photo it switched off comes back. MRPs are not touched.
    version: 41,
    description: 'Rupali, Sunita, Madhu, KC Bra: the old photo stays',
    up: (ctx) => restoreReplacedPhotos(ctx, 41, ['5144', '8004', '8006', '5130-KC-BRA']),
  },
  {
    // The owner's new items list (18-12-2026), with the real SKUs:
    //  * Kavya (on the site as KAVYA) is 1129, Noorie (on the site as 1120) is
    //    7132 - the article and its variant SKUs change; IDs, stock and old
    //    orders stay as they are
    //  * Kareena (Mold) 1128 Rs 249 and Simran 7711 Rs 235, sizes 28-44, are
    //    new: created from catalog-import/catalog.json (existing SKUs are
    //    skipped, as in every catalogue import)
    version: 42,
    description: 'New items 18-12-2026: Kareena 1128, Simran 7711; SKUs Kavya 1129, Noorie 7132',
    async up({ sheets, logger }) {
      await renameProductSkus({ sheets, logger }, 42, NEW_ITEMS_2026_12_18.rename);
      const { startCatalogImport } = await import('../services/catalogImportService.js');
      if (!(await sheets.read('Products', { fresh: true })).length) return;
      try {
        const job = await startCatalogImport({ admin: { admin_id: 'SYSTEM', name: 'System' }, skus: NEW_ITEMS_2026_12_18.new_skus, wait: true });
        logger.info(`Migration v42: ${job.created} article(s) created, ${job.skipped} already there${job.errors.length ? `; problems: ${job.errors.join('; ')}` : ''}`);
      } catch (err) {
        // Admin > Catalogue Import adds what is missing
        logger.error(`Migration v42: new articles not imported (${err.message})`);
      }
    },
  },
  {
    // The owner's list of 18-12-2026 has the real SKUs of two sports bras:
    // Coco Sports 7194 (was 7192) and Karishma Sports 7195 (was 7193). 7194
    // was Joy Sports: the owner's rule - the latest article takes the SKU,
    // the older one keeps it with its name added (7194-JOY-SPORTS), as for
    // 7192-AASHIMA. In this order, so Coco can take 7194 once Joy left it.
    version: 43,
    description: 'SKUs: Joy Sports 7194-JOY-SPORTS, Coco Sports 7194, Karishma Sports 7195',
    up: (ctx) => renameProductSkus(ctx, 43, SPORTS_SKUS_2026_12_18),
  },
  {
    // Four panties added after the size-wise MRP rule ran (v19) still had one
    // MRP for every size. They get the rule now: 40 +12, 42-44 +24, 46 +36.
    // (Articles with their own size-wise MRP are left as they are.)
    version: 44,
    description: 'Size-wise MRP rule for Dolly, Ford, Kate and Style panties',
    async up({ sheets, logger }) {
      const { applySizeMrpRules } = await import('../services/sizeMrpRuleService.js');
      const products = await sheets.read('Products', { fresh: true });
      const ids = products.filter((p) => SIZE_MRP_LATE_SKUS.includes(String(p.sku || '').trim().toUpperCase())).map((p) => p.product_id);
      if (!ids.length) return;
      const res = await applySizeMrpRules({ productIds: ids }, { admin: { admin_id: 'SYSTEM', name: 'System' }, ip: '' });
      logger.info(`Migration v44: size-wise MRP set for ${res.updated.map((u) => u.sku).join(', ') || 'none'}${res.skipped.length ? `; skipped ${res.skipped.map((s) => s.reason).join('; ')}` : ''}`);
    },
  },
  {
    // Nikki Sports 7193 (Rs 67.50, sizes 28-36) from the owner's new items
    // list; the SKU is free since Karishma Sports moved to 7195 (v43). No
    // size-wise MRP: the bra rule starts at 42.
    version: 45,
    description: 'New item: Nikki Sports 7193',
    async up({ sheets, logger }) {
      if (!(await sheets.read('Products', { fresh: true })).length) return;
      const { startCatalogImport } = await import('../services/catalogImportService.js');
      try {
        const job = await startCatalogImport({ admin: { admin_id: 'SYSTEM', name: 'System' }, skus: ['7193'], wait: true });
        logger.info(`Migration v45: ${job.created} article(s) created, ${job.skipped} already there${job.errors.length ? `; problems: ${job.errors.join('; ')}` : ''}`);
      } catch (err) {
        // Admin > Catalogue Import adds what is missing
        logger.error(`Migration v45: Nikki Sports not imported (${err.message})`);
      }
    },
  },
  {
    // The owner's size list of 21-12-2026: bras, sets and panties end at size
    // 40, the articles in the list at the size written there (services/
    // sizeEndService.js). Sizes that go are only set inactive (stock rows stay);
    // added sizes start with 0 stock. Free size articles are not touched.
    version: 46,
    description: 'Last size: 40 for bras, sets and panties, longer for the owner\'s list',
    async up({ sheets, logger }) {
      if (!(await sheets.read('Products', { fresh: true })).length) return;
      const { applySizeEnds } = await import('../services/sizeEndService.js');
      try {
        const res = await applySizeEnds();
        logger.info(`Migration v46: sizes changed for ${res.updated.length} article(s); prices of new sizes: ${res.priced.join(', ') || 'none'}${res.skipped.length ? `; skipped: ${res.skipped.join('; ')}` : ''}`);
      } catch (err) {
        logger.error(`Migration v46: sizes not changed (${err.message}) - change them in Admin > Products > bulk sizes`);
      }
    },
  },
  {
    // The owner corrected the list: Saroj DX and Sarita C-Cup end at 50, not
    // 46. Runs the same size rules again: only what differs is changed, so
    // sizes 48 and 50 of these two come back if v46 had already removed them
    // (with their stock and their own price). Everything else stays as it is.
    version: 47,
    description: 'Saroj DX and Sarita C-Cup: last size 50',
    async up({ sheets, logger }) {
      if (!(await sheets.read('Products', { fresh: true })).length) return;
      const { applySizeEnds } = await import('../services/sizeEndService.js');
      try {
        const res = await applySizeEnds();
        logger.info(`Migration v47: sizes changed for ${res.updated.length} article(s)${res.skipped.length ? `; skipped: ${res.skipped.join('; ')}` : ''}`);
      } catch (err) {
        logger.error(`Migration v47: sizes not changed (${err.message}) - change them in Admin > Products > bulk sizes`);
      }
    },
  },
  {
    // Additive only: Orders.sample_order (blank for older orders = wholesale)
    // + the sample_* settings with their defaults (25% off MRP, minimum 1000).
    version: 48,
    description: 'Sample section: sample orders with their own discount and minimum',
  },
  {
    // Orders made with an admin number were all marked Existing Customer, also
    // for a first-time customer. Only the customer_type columns are corrected.
    version: 49,
    description: 'Customer type of orders made by the team: from the customer\'s own number',
    async up(ctx) {
      await fixOrderCustomerType(ctx, 49);
      await fillSummaryCustomerType(ctx, 49);
    },
  },
];

export const SIZE_MRP_LATE_SKUS = Object.freeze(['DOLLY', 'FORD1', 'KATEPANTY', 'STYLE']);

export const SPORTS_SKUS_2026_12_18 = Object.freeze([
  { from: '7194', to: '7194-JOY-SPORTS', name: 'joy' },
  { from: '7192', to: '7194', name: 'coco' },
  { from: '7193', to: '7195', name: 'karishma' },
]);

export const NEW_ITEMS_2026_12_18 = Object.freeze({
  new_skus: ['1128', '7711'],
  // old SKU -> real SKU, with the article name it must have (never another article)
  rename: [{ from: 'KAVYA', to: '1129', name: 'kavya' }, { from: '1120', to: '7132', name: 'noorie' }],
});

// An article's SKU changes, and with it its variant SKUs (they start with the
// article SKU). Skipped when the new SKU is taken or the article is not there.
async function renameProductSkus({ sheets, logger }, version, renames) {
  const { auditOp } = await import('../services/auditService.js');
  const data = await sheets.readMany(['Products', 'Product_Variants'], { fresh: true });
  const now = new Date().toISOString();
  const bySku = (sku) => data.Products.find((p) => String(p.sku || '').trim().toUpperCase() === sku.toUpperCase());
  const ops = [];
  const done = [];
  for (const { from, to, name } of renames) {
    const product = bySku(from);
    if (!product || !String(product.product_name || '').toLowerCase().includes(name)) continue;
    if (bySku(to)) {
      logger.warn(`Migration v${version}: SKU ${to} is already used - ${from} not renamed`);
      continue;
    }
    ops.push({ op: 'update', sheet: 'Products', id: product.product_id, patch: { sku: to, updated_at: now, updated_by: 'SYSTEM' } });
    for (const v of data.Product_Variants.filter((x) => x.product_id === product.product_id)) {
      const sku = String(v.sku || '');
      if (sku.toUpperCase().startsWith(`${from.toUpperCase()}-`)) {
        ops.push({ op: 'update', sheet: 'Product_Variants', id: v.variant_id, patch: { sku: `${to}${sku.slice(from.length)}`, updated_at: now } });
      }
    }
    ops.push(auditOp({
      admin: { admin_id: 'SYSTEM', name: 'System' }, ip: '', action: 'PRODUCT_UPDATED', entity_type: 'Product', entity_id: product.product_id,
      old_value: { sku: from }, new_value: { sku: to },
    }));
    // a later rename in the same list may take the SKU this one gave up
    product.sku = to;
    done.push(`${from} -> ${to}`);
  }
  if (ops.length) await sheets.commit(ops);
  logger.info(`Migration v${version}: SKU ${done.join(', ') || 'nothing to rename'}`);
}

export const PHOTOS_2026_11_27 = Object.freeze({
  FORD1: 'products/ford-panty-8026.jpg',
});

// Undo replaceProductPhotos for these SKUs: its new main photo was created at
// the same moment the old main photos were switched off (same timestamp).
async function restoreReplacedPhotos({ sheets, logger }, version, skus) {
  const { IMAGE_TYPE, RECORD_STATUS } = await import('../config/constants.js');
  const data = await sheets.readMany(['Products', 'Product_Images'], { fresh: true });
  const now = new Date().toISOString();
  const ops = [];
  const done = [];
  for (const sku of skus) {
    const product = data.Products.find((p) => String(p.sku || '').trim().toUpperCase() === sku.toUpperCase());
    if (!product) continue;
    const main = data.Product_Images.filter((i) => i.product_id === product.product_id && i.image_type === IMAGE_TYPE.MAIN);
    const added = main.find((i) => i.status !== RECORD_STATUS.INACTIVE
      && main.some((o) => o.image_id !== i.image_id && o.status === RECORD_STATUS.INACTIVE && o.updated_at === i.created_at));
    if (!added) continue;
    const old = main.filter((o) => o.status === RECORD_STATUS.INACTIVE && o.updated_at === added.created_at);
    ops.push({ op: 'update', sheet: 'Product_Images', id: added.image_id, patch: { status: RECORD_STATUS.INACTIVE, updated_at: now } });
    for (const o of old) ops.push({ op: 'update', sheet: 'Product_Images', id: o.image_id, patch: { status: RECORD_STATUS.ACTIVE, updated_at: now } });
    done.push(sku);
  }
  if (ops.length) await sheets.commit(ops);
  logger.info(`Migration v${version}: old photo back for ${done.join(', ') || 'no article (nothing to undo)'}`);
}

// A product's main photo becomes the given catalogue image (by SKU). A photo
// that cannot be uploaded is logged and left as it was; the rest go on.
async function replaceProductPhotos({ sheets, logger }, version, photos) {
  const { driveService } = await import('../services/driveService.js');
  const { readCatalogImage } = await import('../services/catalogImportService.js');
  const { DRIVE_FOLDERS, IMAGE_TYPE, RECORD_STATUS } = await import('../config/constants.js');
  const { newId, ID_PREFIX } = await import('../utils/idGenerator.js');
  if (!driveService.enabled) {
    logger.warn(`Migration v${version}: Google Drive is not configured - product photos not changed`);
    return;
  }
  const data = await sheets.readMany(['Products', 'Product_Images'], { fresh: true });
  const now = new Date().toISOString();
  const done = [];
  for (const [sku, rel] of Object.entries(photos)) {
    const product = data.Products.find((p) => String(p.sku || '').trim().toUpperCase() === String(sku).toUpperCase());
    if (!product) {
      logger.warn(`Migration v${version}: article ${sku} not found - photo skipped`);
      continue;
    }
    try {
      const img = await readCatalogImage(rel);
      const { file_id: fileId } = await driveService.upload({
        buffer: img.buffer, mimeType: img.mimeType, filename: `catalog-${sku}-2026-11-27${rel.slice(rel.lastIndexOf('.'))}`, folder: DRIVE_FOLDERS.PRODUCTS,
      });
      const old = data.Product_Images.filter((i) => i.product_id === product.product_id
        && i.image_type === IMAGE_TYPE.MAIN && i.status !== RECORD_STATUS.INACTIVE);
      await sheets.commit([
        ...old.map((i) => ({ op: 'update', sheet: 'Product_Images', id: i.image_id, patch: { status: RECORD_STATUS.INACTIVE, updated_at: now } })),
        {
          op: 'append',
          sheet: 'Product_Images',
          rows: [{
            image_id: newId(ID_PREFIX.image), product_id: product.product_id, drive_file_id: fileId,
            file_url: `https://drive.google.com/file/d/${fileId}/view`, image_type: IMAGE_TYPE.MAIN,
            alt_text: product.product_name, sort_order: 1, status: RECORD_STATUS.ACTIVE, created_at: now, updated_at: now,
          }],
        },
      ]);
      done.push(sku);
    } catch (err) {
      logger.error(`Migration v${version}: photo of ${sku} not changed (${err.message})`);
    }
  }
  logger.info(`Migration v${version}: new photo for ${done.join(', ') || 'no article'}`);
}

// Orders customer_type: was the customer's number in the list when the order was placed?
async function fixOrderCustomerType({ sheets, logger }, version) {
  const { existingAtOrder, CUSTOMER_TYPE_LABEL } = await import('../services/orderSheetColumns.js');
  const data = await sheets.readMany(['Orders', 'Existing_Customers'], { fresh: true });
  const ops = [];
  for (const o of data.Orders) {
    const type = existingAtOrder(o, data.Existing_Customers) ? CUSTOMER_TYPE_LABEL.EXISTING : CUSTOMER_TYPE_LABEL.INBOUND;
    if (o.customer_type !== type) ops.push({ op: 'update', sheet: 'Orders', id: o.order_id, patch: { customer_type: type } });
  }
  for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
  logger.info(`Migration v${version}: customer type corrected on ${ops.length} order(s)`);
}

// Order_Items_Summary customer_type (as at the time of the order) and doer (as in Orders)
async function fillSummaryCustomerType({ sheets, logger }, version) {
  const { SUMMARY_SHEET, SUMMARY_CUSTOMER_TYPE } = await import('../services/itemSummaryService.js');
  const { existingAtOrder } = await import('../services/orderSheetColumns.js');
  const data = await sheets.readMany(['Orders', 'Existing_Customers', SUMMARY_SHEET], { fresh: true });
  const want = new Map(data.Orders.map((o) => [o.order_id, {
    customer_type: existingAtOrder(o, data.Existing_Customers) ? SUMMARY_CUSTOMER_TYPE.EXISTING : SUMMARY_CUSTOMER_TYPE.CALLING,
    doer: String(o.doer || '').trim(),
  }]));
  const ops = [];
  for (const r of data[SUMMARY_SHEET]) {
    const w = want.get(r.order_id);
    if (!w) continue;
    const patch = {};
    if (r.customer_type !== w.customer_type) patch.customer_type = w.customer_type;
    if (w.doer && r.doer !== w.doer) patch.doer = w.doer;
    if (Object.keys(patch).length) ops.push({ op: 'update', sheet: SUMMARY_SHEET, id: r.order_item_id, patch });
  }
  for (let i = 0; i < ops.length; i += 200) await sheets.commit(ops.slice(i, i + 200));
  logger.info(`Migration v${version}: ${ops.length} ${SUMMARY_SHEET} row(s) given Existing / Calling Customer and doer`);
}

// what migration v32 changes (exported for its test)
export const CATALOGUE_2026_11 = Object.freeze({
  new_skus: ['8029', '9013', '7192-AASHIMA', '1130', '7630'],
  online: ['7110V'],
  mrp: { 8006: { old: 110, new: 124 }, 8004: { old: 95, new: 109 }, 5144: { old: 95, new: 109 } },
});
