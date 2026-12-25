// =====================================================================
// GOOGLE SHEETS SCHEMA - the single declaration of the business database.
//
// RULES (enforced by sheetsService + migrationService):
//  * Sheets/columns are only ever ADDED. Nothing here causes deletion.
//  * Column order in the live sheet does not matter - rows are mapped by
//    header name, so an admin may reorder or append their own columns.
//  * The first column of every sheet is its immutable stable ID.
//  * To evolve the schema: add the new column at the END of the list,
//    bump SCHEMA_VERSION and add an entry to server/migrations/index.js.
// =====================================================================

export const SCHEMA_VERSION = 48;

const n = 'number';
const b = 'boolean';

export const SCHEMA = {
  Settings: {
    idField: 'setting_key',
    columns: ['setting_key', 'setting_value', 'data_type', 'description', 'updated_at', 'updated_by'],
    types: {},
  },
  Categories: {
    idField: 'category_id',
    columns: [
      'category_id', 'category_name', 'parent_category', 'slug', 'description',
      'image_file_id', 'image_url', 'status', 'sort_order', 'seo_title', 'seo_description',
      'created_at', 'updated_at',
      // v12: â‚¹ per piece (per set) taken off when the customer chooses "less
      // packing charges". Blank = from the name: Set 4, Bra / Panty 2, else 0.
      'packing_charge',
    ],
    types: { sort_order: n, packing_charge: n },
  },
  Colors: {
    idField: 'color_id',
    columns: ['color_id', 'color_name', 'color_code', 'hex_code', 'swatch_image', 'status', 'sort_order', 'created_at', 'updated_at'],
    types: { sort_order: n },
  },
  Sizes: {
    idField: 'size_id',
    columns: ['size_id', 'size_name', 'sort_order', 'status', 'created_at', 'updated_at'],
    types: { sort_order: n },
  },
  Products: {
    idField: 'product_id',
    columns: [
      'product_id', 'sku', 'product_name', 'slug', 'category_id', 'subcategory', 'description',
      'mrp', 'discount_mode', 'fixed_discount_percent', 'inventory_mode', 'size_ids', 'color_ids',
      'status', 'out_of_stock', 'featured', 'sort_order', 'seo_title', 'seo_description',
      'created_at', 'updated_at', 'created_by', 'updated_by',
      // v5: what exists - PCS / BOX / BOTH (set automatically) and pieces per box
      'sell_mode', 'units_per_box',
      // v6: TRUE = new customers may also buy loose pieces of this article
      'pcs_for_new_customers',
      // v10: colour of the extra pieces in a mix box (colour id / AUTO; blank = Black)
      'box_extra_color',
      // v14: collections the article is also shown in, comma separated
      // (e.g. "online" = Online Collection page); blank = none
      'collections',
      // v27: cost price per piece, typed in the sheet (GBNutex COST); not on the website
      'cost_price',
    ],
    types: {
      cost_price: n,
      mrp: n, fixed_discount_percent: n, sort_order: n, out_of_stock: b, featured: b, units_per_box: n, pcs_for_new_customers: b,
    },
  },
  Product_Images: {
    idField: 'image_id',
    columns: [
      'image_id', 'product_id', 'drive_file_id', 'file_url', 'image_type', 'alt_text',
      'sort_order', 'status', 'created_at', 'updated_at',
    ],
    types: { sort_order: n },
  },
  Product_Variants: {
    idField: 'variant_id',
    columns: [
      'variant_id', 'product_id', 'sku', 'size_id', 'color_id', 'box_id', 'inventory_mode',
      'units_per_box', 'box_mrp', 'mixed_color_description', 'status', 'sort_order',
      'created_at', 'updated_at',
      // v4: size-wise MRP for colour-wise variants (blank = product MRP)
      'variant_mrp',
    ],
    types: { units_per_box: n, box_mrp: n, sort_order: n, variant_mrp: n },
  },
  Inventory: {
    idField: 'inventory_id',
    columns: [
      'inventory_id', 'variant_id', 'product_id', 'color_id', 'size_id', 'box_id',
      'stock_qty', 'reserved_qty', 'available_qty', 'status', 'updated_at', 'updated_by',
    ],
    types: { stock_qty: n, reserved_qty: n, available_qty: n },
  },
  Discount_Slabs: {
    idField: 'slab_id',
    columns: [
      'slab_id', 'label', 'min_amount', 'max_amount', 'discount_percent', 'priority', 'active',
      'start_date', 'end_date', 'deleted', 'created_at', 'updated_at',
    ],
    types: { min_amount: n, max_amount: n, discount_percent: n, priority: n, active: b, deleted: b },
  },
  // v2: list maintained by Nutex (admin panel or typed directly in the sheet).
  // Column A is the customer's mobile number - the natural key the team knows.
  // Customers in this list (status blank or ACTIVE) do not need to meet the
  // normal minimum order value.
  Existing_Customers: {
    idField: 'mobile',
    columns: [
      'mobile', 'customer_name', 'business_name', 'city', 'gstin', 'minimum_order_value',
      'status', 'notes', 'added_at', 'updated_at', 'added_by',
      // v3: other WhatsApp numbers of the same customer (comma separated)
      'alternate_mobiles',
      // v13: address for orders the team places for the customer (admin number)
      'address', 'state', 'pincode',
    ],
    types: { minimum_order_value: n },
  },
  Customers: {
    idField: 'customer_id',
    columns: [
      'customer_id', 'customer_name', 'business_name', 'mobile', 'whatsapp', 'email',
      'billing_address', 'shipping_address', 'city', 'state', 'pincode', 'gstin',
      'created_at', 'updated_at',
      // v3
      'alternate_mobile',
      // v35: blank = India
      'country',
    ],
    types: {},
  },
  Orders: {
    idField: 'order_id',
    columns: [
      'order_id', 'order_number', 'customer_id',
      'customer_name_snapshot', 'business_name_snapshot', 'mobile_snapshot', 'whatsapp_snapshot',
      'email_snapshot', 'billing_address_snapshot', 'shipping_address_snapshot', 'city_snapshot',
      'state_snapshot', 'pincode_snapshot', 'gstin_snapshot', 'order_notes',
      'mrp_subtotal', 'discount_mode_snapshot', 'discount_basis_snapshot', 'discount_basis_amount',
      'discount_percent', 'slab_id_snapshot', 'discount_amount', 'final_payable', 'total_qty',
      'minimum_order_value_snapshot', 'minimum_order_met',
      'order_status', 'payment_status', 'locked', 'stock_state', 'revision', 'idempotency_key',
      'courier_name', 'tracking_number', 'dispatch_note', 'cancel_reason',
      'created_at', 'updated_at', 'locked_at', 'payment_submitted_at', 'verified_at',
      'dispatched_at', 'completed_at', 'cancelled_at',
      // v2
      'customer_type_snapshot',
      // v3
      'alternate_mobile_snapshot',
      // v8: ONLINE (UPI QR step) or OFFLINE (online payment was switched off:
      // the team confirms the order). Blank = ONLINE (older orders).
      'payment_mode_snapshot',
      // v9: flat amount the admin takes off the order total ("Less: Packing
      // charges", e.g. the customer does not want boxes). Blank = 0.
      'packing_deduction',
      // v11: admin number that placed the order for a customer (blank = the
      // customer ordered themselves)
      'placed_by_mobile',
      // v12: TRUE = the customer chose "less packing charges" at checkout;
      // packing_deduction then follows the items. Blank = no.
      'less_packing',
      // v18: last 4 digits of the Aadhaar number (customers without GST) -
      // only these are kept and printed on the bill (XXXX XXXX 1234)
      'aadhaar_last4',
      // v20: who packs the order (Packers sheet) and when the packing slip went out
      'packer_id', 'packer_name', 'packing_assigned_at', 'packing_slip_sent_at',
      // v23 (columns BD..BG): who handles the order (Ramesh for existing
      // customers, Mayank for inbound - Settings), bill PDF link, packing
      // person, Existing Customer / Inbound Customer
      'doer', 'bill_link', 'packing_person', 'customer_type',
      // v29: pieces of the order (a box counts its pieces) and boxes - what
      // the packing slip shows; total_qty counts boxes and pieces as units
      'total_pcs', 'total_boxes',
      // v33: TRUE = placed by the owner / main admin with "Give discount"
      // unticked: every item at MRP (edits keep it). Blank = normal discount.
      'no_discount',
      // v35: country of the address (orders from abroad). Blank = India.
      'country_snapshot',
      // v48: TRUE = made in the Sample section (own discount and minimum,
      // loose pieces). Blank = normal wholesale order.
      'sample_order',
    ],
    types: {
      mrp_subtotal: n, discount_basis_amount: n, discount_percent: n, discount_amount: n,
      final_payable: n, total_qty: n, minimum_order_value_snapshot: n, minimum_order_met: b,
      locked: b, revision: n, packing_deduction: n, less_packing: b, total_pcs: n, total_boxes: n,
      no_discount: b, sample_order: b,
    },
  },
  // v24: cancelled orders are MOVED here from Orders (same columns), so the
  // Orders sheet only shows live orders. Reopened orders move back.
  // The website reads both sheets as one list of orders.
  Cancelled_Orders: {
    idField: 'order_id',
    columns: [],
    types: {},
  },
  Order_Items: {
    idField: 'order_item_id',
    columns: [
      'order_item_id', 'order_id', 'order_number', 'revision', 'product_id', 'variant_id',
      'sku_snapshot', 'product_name_snapshot', 'category_snapshot', 'inventory_mode_snapshot',
      'size_snapshot', 'color_snapshot', 'box_snapshot', 'units_per_box_snapshot', 'qty',
      'mrp_unit_snapshot', 'discount_percent_snapshot', 'wholesale_unit_snapshot',
      'line_mrp_total', 'line_total', 'status', 'created_at',
      // v7: pieces taken per inventory row for one unit (JSON) - set for
      // boxes packed from loose colour stock; blank = this variant's own row
      'stock_components',
    ],
    types: {
      revision: n, units_per_box_snapshot: n, qty: n, mrp_unit_snapshot: n,
      discount_percent_snapshot: n, wholesale_unit_snapshot: n, line_mrp_total: n, line_total: n,
    },
  },
  // v25: order items in pieces, like the IMS, with bill number and party
  // (boxes = "Mix Color", pieces = boxes x pieces per box). One row per
  // active Order_Items row (same order_item_id).
  // v30: every order is here from the moment it is placed; a CANCELLED
  // order's rows leave. DERIVED: rows may be removed; everything stays in
  // Order_Items, so nothing is lost.
  Order_Items_Summary: {
    idField: 'order_item_id',
    derived: true,
    columns: [
      'order_item_id', 'order_id', 'bill_no', 'order_date', 'party_name', 'customer_name', 'mobile', 'city',
      'sku', 'product_name', 'category', 'size', 'item_colour', 'qty_pcs', 'sold_in', 'boxes', 'pcs_per_box',
      'mrp_per_pc', 'discount_percent', 'rate_per_pc', 'mrp_total', 'amount', 'revision', 'created_at',
      // v26: when the order was marked Handed over
      'handover_date',
      // v36: Existing Customer (mobile in Existing_Customers) / Calling Customer,
      // and who handles the order (as Orders.doer)
      'customer_type', 'doer',
    ],
    types: {
      qty_pcs: n, boxes: n, pcs_per_box: n, mrp_per_pc: n, discount_percent: n, rate_per_pc: n, mrp_total: n, amount: n, revision: n,
      order_date: 'datetime', handover_date: 'datetime',
    },
  },
  // v27: sales register, one row per item of every HANDED OVER order. The
  // team fills MODE / PLATFORM (dropdowns) and PACKING COST; the formula
  // columns (below) are written as sheet formulas.
  GBNutex: {
    idField: 'BILL',
    columns: [
      'DATE', 'BILL', 'S NO', 'MODE', 'PLATFORM', 'CLIENT NAME', 'PRODUCT', 'PRODUCT UNIT', 'Unit', 'QTY',
      'PRICE', 'REVENUE', 'COST', 'ONLINE PACKING', 'PACKING COST', 'FINAL REVENUE', 'FINAL COST',
      'GROSS PROFIT', 'GP PERCENTAGE',
    ],
    types: {
      DATE: 'datetime', QTY: n, PRICE: n, REVENUE: n, COST: n, 'ONLINE PACKING': n, 'PACKING COST': n,
    },
  },
  Payments: {
    idField: 'payment_id',
    columns: [
      'payment_id', 'order_id', 'order_number', 'amount', 'expected_amount', 'payment_method',
      'utr', 'proof_file_id', 'proof_url', 'status', 'idempotency_key', 'customer_note',
      'submitted_at', 'verified_at', 'verified_by', 'remarks',
    ],
    types: { amount: n, expected_amount: n },
  },
  Order_Status_History: {
    idField: 'history_id',
    columns: [
      'history_id', 'order_id', 'order_number', 'from_status', 'to_status', 'actor_type',
      'actor_id', 'note', 'created_at',
    ],
    types: {},
  },
  // v31: goods coming back from handed-over orders, one row per return (its
  // credit note PDF is built from these rows) and one per item and condition
  Sales_Returns: {
    idField: 'return_id',
    columns: [
      'return_id', 'return_number', 'order_id', 'order_number', 'party_name', 'customer_name', 'mobile', 'city',
      'reason', 'total_pcs', 'good_pcs', 'damaged_pcs', 'subtotal', 'packing_less', 'credit_amount', 'status',
      'made_by_id', 'made_by_name', 'created_at', 'cancelled_at', 'cancelled_by', 'cancel_reason',
    ],
    types: {
      total_pcs: n, good_pcs: n, damaged_pcs: n, subtotal: n, packing_less: n, credit_amount: n,
    },
  },
  Sales_Return_Items: {
    idField: 'return_item_id',
    columns: [
      'return_item_id', 'return_id', 'return_number', 'order_item_id', 'order_id', 'bill_no', 'sku', 'product_name',
      'size', 'item_colour', 'sold_in', 'qty', 'qty_pcs', 'rate_per_pc', 'amount', 'condition', 'status', 'created_at',
      // v39: item-wise credit notes (Admin > Sales Returns > Create CN). What the
      // returned unit is (stock goes back by it, the credit note prints it), and
      // not_given = TRUE when the item was never supplied to the party (owner /
      // main admin overwrote "Not given"); then order_item_id / bill_no are blank.
      'variant_id', 'product_id', 'stock_components', 'inventory_mode', 'units_per_box', 'mrp_unit', 'discount_percent', 'not_given',
    ],
    types: {
      qty: n, qty_pcs: n, rate_per_pc: n, amount: n, units_per_box: n, mrp_unit: n, discount_percent: n, not_given: b,
    },
  },
  // v20: people who pack orders; the packing slip (no amounts) goes to their WhatsApp
  Packers: {
    idField: 'packer_id',
    columns: ['packer_id', 'name', 'mobile', 'status', 'notes', 'created_at', 'updated_at'],
    types: {},
  },
  Admin_Users: {
    idField: 'admin_id',
    columns: [
      'admin_id', 'email', 'name', 'password_hash', 'role', 'status', 'session_version',
      'last_login_at', 'created_at', 'updated_at',
      // v17: sub admins - mobile (login + admin order number) and what they may see
      'mobile', 'permissions',
    ],
    types: { session_version: n },
  },
  Audit_Log: {
    idField: 'audit_id',
    columns: [
      'audit_id', 'timestamp', 'admin_id', 'actor_type', 'action', 'entity_type', 'entity_id',
      'old_value', 'new_value', 'reason', 'notes', 'ip',
    ],
    types: {},
  },
  Schema_Version: {
    idField: 'version',
    columns: ['version', 'applied_at', 'description', 'app_version'],
    types: { version: n },
  },
};

SCHEMA.Cancelled_Orders.columns = SCHEMA.Orders.columns;
SCHEMA.Cancelled_Orders.types = SCHEMA.Orders.types;

/**
 * Sheets whose rows move between a main sheet and an archive sheet when one
 * column gets a value (sheetsService.commit does the move, atomically).
 */
export const ARCHIVES = {
  Orders: { archive: 'Cancelled_Orders', column: 'order_status', value: 'CANCELLED' },
};

// v22: every *_at column (and Audit_Log.timestamp) is a real date-time cell
// in the sheet (shown as 21/10/2026 15:45:08), not text. The website still
// works with ISO strings - sheetsService converts on read and write.
// Date-only slab windows typed in the sheet are read back as YYYY-MM-DD.
for (const def of Object.values(SCHEMA)) {
  for (const col of def.columns) {
    if (!def.types[col] && (col.endsWith('_at') || col === 'timestamp')) def.types[col] = 'datetime';
  }
}
SCHEMA.Discount_Slabs.types.start_date = 'date';

// GBNutex: dropdowns and per-row formulas (they refer to their own row, so
// they work in any row the website appends to)
{
  const cols = SCHEMA.GBNutex.columns;
  const letter = (name) => {
    let s = '';
    for (let x = cols.indexOf(name) + 1; x; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
    return s;
  };
  const at = (name) => `INDIRECT("${letter(name)}"&ROW())`;
  SCHEMA.GBNutex.dropdowns = {
    MODE: ['Online', 'Offline', 'Ecom Client'],
    PLATFORM: ['Meesho NAL', 'Meesho NKF', 'Flipkart NAL', 'Flipkart NKF', 'Myntra NAL', 'Myntra NKF', 'Snapdeal', 'Amazon', 'Website'],
  };
  SCHEMA.GBNutex.formulas = {
    'S NO': '=ROW()-1',
    'FINAL REVENUE': `=IF(${at('REVENUE')}="","",${at('REVENUE')}-N(${at('ONLINE PACKING')}))`,
    'FINAL COST': `=IF(${at('COST')}="","",${at('COST')}+N(${at('PACKING COST')}))`,
    'GROSS PROFIT': `=IF(OR(${at('FINAL REVENUE')}="",${at('FINAL COST')}=""),"",${at('FINAL REVENUE')}-${at('FINAL COST')})`,
    'GP PERCENTAGE': `=IF(${at('GROSS PROFIT')}="","",IFERROR(${at('GROSS PROFIT')}/${at('FINAL REVENUE')}*100,""))`,
  };
}
SCHEMA.Discount_Slabs.types.end_date = 'date';

// Columns typed by hand that must stay text (leading zeros, +91, long numbers)
export const TEXT_COLUMNS = {
  Existing_Customers: ['mobile', 'alternate_mobiles', 'gstin'],
  Customers: ['mobile', 'whatsapp', 'pincode', 'gstin', 'alternate_mobile'],
  Orders: ['order_number', 'mobile_snapshot', 'whatsapp_snapshot', 'pincode_snapshot', 'gstin_snapshot', 'alternate_mobile_snapshot'],
  Cancelled_Orders: ['order_number', 'mobile_snapshot', 'whatsapp_snapshot', 'pincode_snapshot', 'gstin_snapshot', 'alternate_mobile_snapshot'],
  Order_Items: ['order_number'],
  Order_Items_Summary: ['bill_no', 'mobile'],
  Payments: ['utr', 'order_number'],
  Order_Status_History: ['order_number'],
  Settings: ['setting_value'],
  Packers: ['mobile'],
  Sales_Returns: ['return_number', 'order_number', 'mobile'],
  Sales_Return_Items: ['return_number', 'bill_no'],
};

export const SHEET_NAMES = Object.keys(SCHEMA);

// Sheets served from the short-lived server cache for public catalog pages.
// Checkout, order creation, payment and inventory writes ALWAYS re-read fresh.
export const CATALOG_SHEETS = [
  'Settings', 'Categories', 'Colors', 'Sizes', 'Products', 'Product_Images',
  'Product_Variants', 'Inventory', 'Discount_Slabs', 'Existing_Customers',
  // only the sub admins' mobiles are kept (owner / main admin numbers order without minimum)
  'Admin_Users',
];
