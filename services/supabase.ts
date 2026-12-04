import { createClient, RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { MenuItem, SaleTransaction, User, Expense, AuditLog, InventoryItem, StockCount, CountItem, StockCountEntry } from '../types';
import { KITCHEN_RECIPES, MENU_ITEMS, REMOVED_MENU_ITEM_IDS } from '../constants';
import { SEED_COUNT_ITEMS, RETIRED_COUNT_ITEM_IDS } from '../constants/stockCounts';

// ────────────────────────────────────────────────
// Supabase Configuration
// ────────────────────────────────────────────────
const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://wmkefywbmydjnyqhvepv.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indta2VmeXdibXlkam55cWh2ZXB2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjM2ODAwMjMsImV4cCI6MjA3OTI1NjAyM30.Hp53NUqr0NPE8KuAGwiBYE0UwDX_AdeJXiy_x4p4BSE';

// Injected at build time via vite.config.ts `define`.
declare const __APP_BUILD_ID__: string | undefined;

export const supabase = createClient(supabaseUrl, supabaseKey);

// Unique per build (set in vite.config.ts). Guarantees the catalog sync runs
// once per deployment rather than once per device launch — and lets us log
// which build performed it.
export const APP_BUILD_ID: string =
  (typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__) || 'dev';


// Helper for safe query handling
const safeFetch = async <T>(query: any): Promise<T[]> => {
  try {
    const { data, error, status } = await query;
    if (error) {
      if (error.code === '42P01' || status === 404) return [];
      console.warn('Supabase Fetch Error:', error.message);
      return [];
    }
    return data || [];
  } catch (e: any) {
    console.warn('Supabase Exception:', e.message);
    return [];
  }
};

// ────────────────────────────────────────────────
// Interfaces & Types
// ────────────────────────────────────────────────
export interface Promotion {
  discount_percent: number;
}

export interface InventoryRow {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  category: InventoryItem['category'];
  low_stock_threshold?: number | null;
  lowStockThreshold?: number | null;
}

// ────────────────────────────────────────────────
// Database Operations Object (DB)
// ────────────────────────────────────────────────
export const DB = {
  // --- Users ---
  async getUsers(): Promise<User[]> {
    return await safeFetch<User>(supabase.from('users').select('*'));
  },

  async saveUser(user: User): Promise<void> {
    const { error } = await supabase.from('users').upsert({
      id: user.id,
      name: user.name,
      role: user.role,
      pin: user.pin,
      avatar: user.avatar,
    });
    if (error) console.error('saveUser failed:', error.message);
  },

  async deleteUser(id: string): Promise<void> {
    const { error } = await supabase.from('users').delete().eq('id', id);
    if (error) console.error('deleteUser failed:', error.message);
  },

  // --- Active Promotion ---
  async getActivePromotion(): Promise<Promotion | null> {
    try {
      const eatNowIso = new Date().toISOString();

      const { data, error } = await supabase
        .from('promotions')
        .select('discount_percent')
        .eq('is_active', true)
        .lte('start_datetime', eatNowIso)
        .gte('end_datetime', eatNowIso)
        .order('start_datetime', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error || !data) return null;

      return { discount_percent: data.discount_percent };
    } catch (err: any) {
      console.error('getActivePromotion crashed:', err.message);
      return null;
    }
  },

  // --- Menu Items ---
  async getMenuItems(): Promise<MenuItem[]> {
    const data = await safeFetch<any>(supabase.from('menu_items').select('*'));
    return data.map((item: any) => ({
      ...item,
      lowStockThreshold: item.low_stock_threshold || item.lowStockThreshold || 0,
      promoPrice: item.promo_price ?? null,
      promoStart: item.promo_start ?? null,
      promoEnd: item.promo_end ?? null,
      promoLabel: item.promo_label ?? null,
    }));
  },

  async saveMenuItem(item: MenuItem): Promise<void> {
    const { error } = await supabase.from('menu_items').upsert({
      id: item.id,
      name: item.name,
      price: item.price,
      category: item.category,
      image: item.image,
      description: item.description,
      stock: item.stock,
      low_stock_threshold: item.lowStockThreshold,
      // promo_* columns are intentionally not written here, so renaming an item
      // or changing its regular price never wipes a special that is running.
      digitax_item_id: item.digitax_item_id,
      item_class_code: item.item_class_code,
      package_unit_code: item.package_unit_code,
      quantity_unit_code: item.quantity_unit_code,
      tax_type_code: item.tax_type_code,
    });
    if (error) console.error('saveMenuItem failed:', error.message);
  },

  async deleteMenuItem(id: string): Promise<void> {
    const { error } = await supabase.from('menu_items').delete().eq('id', id);
    if (error) console.error('deleteMenuItem failed:', error.message);
  },

  // --- AUTOMATIC CATALOG SYNC ---
  // Pushes the code-defined catalog (constants.ts MENU_ITEMS) to Supabase the
  // first time each new build runs, so menu changes made in code go live right
  // after a deployment. Live stock counts are preserved: only id/name/price/
  // category/description/image are synced, never stock. Items listed in
  // REMOVED_MENU_ITEM_IDS are deleted once, then remembered in localStorage so
  // an admin re-adding an item manually (e.g. a sold-out special) is never
  // clobbered on the next launch.
  async syncMenuCatalog(buildId: string): Promise<void> {
    const flagKey = `menu-catalog-sync:${buildId}`;
    if (typeof window !== 'undefined' && window.localStorage.getItem(flagKey)) return;

    try {
      // Snapshot current cloud rows (stock) before writing anything.
      const cloud = await safeFetch<any>(supabase.from('menu_items').select('*'));

      const cloudRow = (id: string) => cloud.find((c: any) => c.id === id);
      const payload = MENU_ITEMS.map(item => ({
        id: item.id,
        name: item.name,
        price: item.price,
        category: item.category as string,
        image: item.image,
        description: item.description ?? null,
        stock: cloudRow(item.id)?.stock ?? item.stock,
        low_stock_threshold: cloudRow(item.id)?.low_stock_threshold ?? item.lowStockThreshold,
      }));

      // Upsert in chunks to stay within request limits.
      for (let i = 0; i < payload.length; i += 50) {
        const { error } = await supabase.from('menu_items').upsert(payload.slice(i, i + 50));
        if (error) throw new Error(error.message);
      }

      // One-time deletion of items retired from the menu.
      const retireKey = `menu-retired-items`;
      let alreadyRetired: string[] = [];
      if (typeof window !== 'undefined') {
        try { alreadyRetired = JSON.parse(window.localStorage.getItem(retireKey) || '[]'); } catch { alreadyRetired = []; }
      }
      const toRemove = REMOVED_MENU_ITEM_IDS.filter(id => !alreadyRetired.includes(id));
      for (const id of toRemove) {
        const { error } = await supabase.from('menu_items').delete().eq('id', id);
        if (error) console.error(`syncMenuCatalog: failed to remove ${id}:`, error.message);
      }
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(retireKey, JSON.stringify([...alreadyRetired, ...toRemove]));
      }

      if (typeof window !== 'undefined') window.localStorage.setItem(flagKey, 'done');
      console.log(`[menu-catalog] synced ${payload.length} items to Supabase (build ${buildId})`);
    } catch (err: any) {
      // Never block startup over a sync failure; it will retry next launch.
      console.warn('[menu-catalog] sync failed, will retry next launch:', err?.message || err);
    }
  },

  // One-time-per-seed-version push of the stock-count checklists (count_items)
  // to Supabase, so a revised document list (e.g. the latest Chefs Inventory
  // and the new Home Inventory for the supplier) reaches devices whose cloud
  // table was already populated. Seed rows are upserted as-is; ids in
  // RETIRED_COUNT_ITEM_IDS are removed once. Rows the admin added with their
  // own ids are never touched. Flagged in localStorage so admin edits made
  // afterwards stick until the seed version is bumped in constants/stockCounts.
  async syncCountItemsSeed(seedVersion: string): Promise<void> {
    const flagKey = `count-items-seed:${seedVersion}`;
    if (typeof window !== 'undefined' && window.localStorage.getItem(flagKey)) return;

    try {
      const payload = SEED_COUNT_ITEMS.map(item => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        roles: item.roles,
        section: item.section,
        active: item.active,
      }));

      for (let i = 0; i < payload.length; i += 50) {
        const { error } = await supabase.from('count_items').upsert(payload.slice(i, i + 50));
        if (error) throw new Error(error.message);
      }

      for (const id of RETIRED_COUNT_ITEM_IDS) {
        const { error } = await supabase.from('count_items').delete().eq('id', id);
        if (error) console.error(`syncCountItemsSeed: failed to remove ${id}:`, error.message);
      }

      if (typeof window !== 'undefined') window.localStorage.setItem(flagKey, 'done');
      console.log(`[count-items] seeded ${payload.length} items (seed ${seedVersion})`);
    } catch (err: any) {
      // Never block startup over a sync failure; it will retry next launch.
      console.warn('[count-items] seed sync failed, will retry next launch:', err?.message || err);
    }
  },

  // --- Inventory ---
  async getInventory(): Promise<InventoryItem[]> {
    const data = await safeFetch<any>(supabase.from('inventory').select('*'));
    return data.map((i: any) => ({
      id: i.id,
      name: i.name,
      quantity: i.quantity,
      unit: i.unit,
      category: i.category,
      lowStockThreshold: i.low_stock_threshold ?? i.lowStockThreshold ?? 0,
    }));
  },

  async saveInventoryItem(item: InventoryItem): Promise<void> {
    const { error } = await supabase.from('inventory').upsert({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      category: item.category,
      low_stock_threshold: item.lowStockThreshold,
    });
    if (error) console.error('saveInventoryItem failed:', error.message);
  },

  async deleteInventoryItem(id: string): Promise<void> {
    const { error } = await supabase.from('inventory').delete().eq('id', id);
    if (error) console.error('deleteInventoryItem failed:', error.message);
  },

  subscribeToInventory(
    onUpdate: (item: InventoryItem) => void,
    onDelete?: (id: string) => void
  ): () => void {
    const channel = supabase
      .channel('inventory-realtime')
      .on(
        'postgres_changes' as const,
        { event: '*', schema: 'public', table: 'inventory' },
        (payload: RealtimePostgresChangesPayload<InventoryRow>) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = payload.old?.id;
            if (deletedId && onDelete) onDelete(deletedId);
            return;
          }

          const raw = payload.new;
          if (!raw) return;

          const item: InventoryItem = {
            id: raw.id,
            name: raw.name,
            quantity: raw.quantity,
            unit: raw.unit,
            category: raw.category,
            lowStockThreshold: raw.low_stock_threshold ?? raw.lowStockThreshold ?? 0,
          };
          onUpdate(item);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  },

  async deductKitchenInventory(
    saleItems: { id: string; quantity: number }[]
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data: currentInv, error: fetchError } = await supabase
        .from('inventory')
        .select('id, quantity');

      if (fetchError || !currentInv) return { success: false, error: fetchError?.message };

      const currentInventory = currentInv as Array<{ id: string; quantity: number }>;
      const invMap = new Map<string, number>(
        currentInventory.map((item) => [item.id, Number(item.quantity)])
      );
      const updates: { id: string; quantity: number }[] = [];

      for (const item of saleItems) {
        const recipes = KITCHEN_RECIPES[item.id] || [];
        for (const rec of recipes) {
          const deductQty = Number(rec.amount) * item.quantity;
          const currentQty = Number(invMap.get(rec.invId) ?? 0);
          if (deductQty > 0) {
            const newQty = Math.max(0, currentQty - deductQty);
            updates.push({ id: rec.invId, quantity: newQty });
            invMap.set(rec.invId, newQty);
          }
        }
      }

      for (const update of updates) {
        const { error } = await supabase
          .from('inventory')
          .update({ quantity: update.quantity })
          .eq('id', update.id);
        if (error) throw error;
      }

      return { success: true };
    } catch (err: any) {
      console.error('Supabase deduction failed:', err.message);
      return { success: false, error: err.message };
    }
  },

  // --- Transactions ---
  async getTransactions(): Promise<SaleTransaction[]> {
    const PAGE_SIZE = 1000;
    let allRows: any[] = [];
    let from = 0;

    while (true) {
      const page = await safeFetch<any[]>(
        supabase
          .from('transactions')
          .select('*')
          .order('date', { ascending: false })
          .range(from, from + PAGE_SIZE - 1)
      );
      if (!page || page.length === 0) break;
      allRows = allRows.concat(page);
      if (page.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }

    return allRows.map((t: any) => ({
      id: t.id,
      date: t.date,
      total: t.total,
      paymentMethod: t.payment_method,
      status: t.status || 'Paid',
      cashierName: t.cashier_name,
      tableNumber: t.table_number,
      orderType: t.order_type,
      items: t.items,
      updatedBy: t.updated_by,
      updatedAt: t.updated_at,
    }));
  },

  async saveTransaction(transaction: SaleTransaction): Promise<void> {
    const { error } = await supabase.from('transactions').upsert({
      id: transaction.id,
      date: transaction.date,
      total: transaction.total,
      payment_method: transaction.paymentMethod,
      status: transaction.status,
      cashier_name: transaction.cashierName,
      table_number: transaction.tableNumber,
      order_type: transaction.orderType,
      items: transaction.items,
      updated_by: transaction.updatedBy,
      updated_at: transaction.updatedAt,
    });
    if (error) console.error('saveTransaction failed:', error.message);
  },

  async updateTransactionDate(id: string, newDate: string): Promise<void> {
    const { error } = await supabase.from('transactions').update({ date: newDate }).eq('id', id);
    if (error) console.error('updateTransactionDate failed:', error.message);
  },

  async deleteTransaction(id: string): Promise<void> {
    const { error } = await supabase.from('transactions').delete().eq('id', id);
    if (error) console.error('deleteTransaction failed:', error.message);
  },

  // --- Expenses ---
  async getExpenses(): Promise<Expense[]> {
    const data = await safeFetch<any>(
      supabase.from('expenses').select('*').order('date', { ascending: false })
    );
    return data.map((e: any) => ({
      id: e.id,
      date: e.date,
      description: e.description,
      amount: e.amount,
      category: e.category,
      recordedBy: e.recorded_by,
      supplierSource: e.supplier_source || e.supplierSource || undefined,
      itemName: e.item_name || e.itemName || undefined,
      quantity: e.quantity ?? undefined,
      unitCost: e.unit_cost ?? e.unitCost ?? undefined,
      note: e.note || undefined,
    }));
  },

  async saveExpense(expense: Expense): Promise<void> {
    const extendedPayload = {
      id: expense.id,
      date: expense.date,
      description: expense.description,
      amount: expense.amount,
      category: expense.category,
      recorded_by: expense.recordedBy,
      supplier_source: expense.supplierSource,
      item_name: expense.itemName,
      quantity: expense.quantity,
      unit_cost: expense.unitCost,
      note: expense.note,
    };

    const legacyPayload = {
      id: expense.id,
      date: expense.date,
      description: expense.description,
      amount: expense.amount,
      category: expense.category,
      recorded_by: expense.recordedBy,
    };

    const { error } = await supabase.from('expenses').insert(extendedPayload as any);
    if (error) {
      const legacyError = await supabase.from('expenses').insert(legacyPayload as any);
      if (legacyError.error) console.error('saveExpense failed:', legacyError.error.message);
    }
  },

  async deleteExpense(id: string): Promise<void> {
    const { error } = await supabase.from('expenses').delete().eq('id', id);
    if (error) console.error('deleteExpense failed:', error.message);
  },

  // Fix a wrongly-entered expense in place (admin correction). Uses upsert so
  // it works whether the row carries the full schema or the legacy subset.
  async updateExpense(expense: Expense): Promise<void> {
    const { error } = await supabase.from('expenses').upsert({
      id: expense.id,
      date: expense.date,
      description: expense.description,
      amount: expense.amount,
      category: expense.category,
      recorded_by: expense.recordedBy,
      supplier_source: expense.supplierSource ?? null,
      item_name: expense.itemName ?? null,
      quantity: expense.quantity ?? null,
      unit_cost: expense.unitCost ?? null,
      note: expense.note ?? null,
    });
    if (error) {
      // Legacy table without extra columns: retry with the core subset.
      const legacy = await supabase.from('expenses').upsert({
        id: expense.id,
        date: expense.date,
        description: expense.description,
        amount: expense.amount,
        category: expense.category,
        recorded_by: expense.recordedBy,
      });
      if (legacy.error) console.error('updateExpense failed:', legacy.error.message);
    }
  },

  // --- Audit Logs ---
  async getAuditLogs(): Promise<AuditLog[]> {
    const data = await safeFetch<any>(
      supabase.from('audit_logs').select('*').order('date', { ascending: false }).limit(5000)
    );
    return data.map((l: any) => ({
      id: l.id,
      date: l.date,
      userId: l.user_id,
      userName: l.user_name,
      action: l.action,
      details: l.details,
      severity: l.severity,
    }));
  },

  async saveAuditLog(log: AuditLog): Promise<void> {
    const { error } = await supabase.from('audit_logs').insert({
      id: log.id,
      date: log.date,
      user_id: log.userId,
      user_name: log.userName,
      action: log.action,
      details: log.details,
      severity: log.severity,
    });
    if (error) console.error('saveAuditLog failed:', error.message);
  },

  // --- STAFF STOCK COUNTS ---
  // count_items = the admin-editable checklist of items each role keys in.
  // stock_counts = one submitted count sheet (entries JSON) per submission.
  async getCountItems(): Promise<CountItem[]> {
    const data = await safeFetch<any>(
      supabase.from('count_items').select('*').order('section', { ascending: true }).order('name', { ascending: true })
    );
    return data.map((r: any) => ({
      id: r.id,
      inventoryId: r.inventory_id ?? r.inventoryId ?? undefined,
      name: r.name,
      unit: r.unit || 'pcs',
      roles: Array.isArray(r.roles) ? r.roles : [],
      section: (['Kitchen', 'Bar', 'Front of House', 'Home Inventory'].includes(r.section)
        ? r.section
        : 'Kitchen') as CountItem['section'],
      active: r.active !== false,
    }));
  },

  async saveCountItem(item: CountItem): Promise<void> {
    const { error } = await supabase.from('count_items').upsert({
      id: item.id,
      inventory_id: item.inventoryId ?? null,
      name: item.name,
      unit: item.unit,
      roles: item.roles,
      section: item.section,
      active: item.active,
    });
    if (error) throw new Error(`saveCountItem failed: ${error.message}`);
  },

  async deleteCountItem(id: string): Promise<void> {
    const { error } = await supabase.from('count_items').delete().eq('id', id);
    if (error) throw new Error(`deleteCountItem failed: ${error.message}`);
  },

  async getStockCounts(): Promise<StockCount[]> {
    const data = await safeFetch<any>(
      supabase.from('stock_counts').select('*').order('date', { ascending: false }).limit(2000)
    );
    return data.map(mapStockCount);
  },

  async saveStockCount(count: StockCount): Promise<void> {
    const { error } = await supabase.rpc('submit_stock_count', {
      p_count: {
        id: count.id,
        countDate: count.countDate,
        staffId: count.staffId,
        entries: count.entries,
        note: count.note ?? null,
      },
    });
    if (error) throw new Error(`saveStockCount failed: ${error.message}`);
  },

  async deleteStockCount(id: string): Promise<void> {
    const { error } = await supabase.from('stock_counts').delete().eq('id', id);
    if (error) console.error('deleteStockCount failed:', error.message);
  },
};

function mapStockCount(r: any): StockCount {
  const entries: StockCountEntry[] = Array.isArray(r.entries)
    ? r.entries.map((e: any) => ({
        itemId: e.itemId ?? e.item_id ?? '',
        inventoryId: e.inventoryId ?? e.inventory_id ?? undefined,
        itemName: e.itemName ?? e.item_name ?? '',
        unit: e.unit ?? 'pcs',
        opening: Number(e.opening ?? 0),
        purchased: Number(e.purchased ?? 0),
        sold: Number(e.sold ?? 0),
        closing: Number(e.closing ?? 0),
      }))
    : [];
  return {
    id: r.id,
    date: r.date,
    countDate: r.count_date ?? r.countDate ?? r.date,
    role: r.role,
    staffId: r.staff_id ?? r.staffId ?? '',
    staffName: r.staff_name ?? r.staffName ?? '',
    entries,
    note: r.note ?? undefined,
  };
}
