/**
 * Buyer figures for one calendar month of online orders: how many people bought,
 * how many came back, and what an order is worth on average.
 *
 * Counted orders are the paid ones — every status past "new" (paid, delivering,
 * delivered). An unpaid "new" order is a basket nobody settled, so it is reported
 * apart and kept out of every figure below.
 *
 * A buyer is the signed-in account that placed the order, or failing that the
 * phone number on it: a guest checkout has no account, and the same person
 * ordering twice as a guest is still one buyer. An order with neither is counted
 * in the order totals but cannot be tied to anyone.
 */

export type MonthStatsOrder = {
  status: string;
  /** Where the order came from: "web" (site checkout and site chat), "messenger", … */
  source?: string | null;
  createdAt: string | null;
  auth?: { uid?: string | null } | null;
  customer?: { phoneNumber?: string | null } | null;
  totals?: { grandTotal?: number | null } | null;
};

export type OrderMonthStats = {
  /** Paid orders created in the month. */
  orders: number;
  /** Orders created in the month that were never paid. */
  unpaidOrders: number;
  /** Sum of the paid orders' grand totals, delivery included. */
  revenue: number;
  /** revenue / orders, rounded to whole tögrög; 0 with no orders. */
  averageOrderValue: number;
  /** Middle grand total — less swayed than the average by one large order. */
  medianOrderValue: number;
  /** Distinct people with a paid order in the month. */
  buyers: number;
  /** Buyers whose first ever paid order fell in this month. */
  newBuyers: number;
  /** Buyers with two or more paid orders inside the month. */
  repeatBuyersInMonth: number;
  /** Buyers with two or more paid orders by the end of the month, counting earlier months. */
  repeatBuyersOverall: number;
  /** Paid orders with neither an account nor a phone number. */
  unidentifiedOrders: number;
  /** Every order created in the month, paid or not, by where it stands now. */
  byStatus: Record<OrderStage, number>;
  /** Orders created in the month, per channel, busiest first; web and messenger always present. */
  bySource: SourceStats[];
};

export type OrderStage = "new" | "paid" | "delivering" | "delivered";

export type SourceStats = {
  source: string;
  /** Orders created through the channel, paid or not. */
  created: number;
  /** Of those, the ones that were paid. */
  paid: number;
  /** Grand total of the paid ones. */
  revenue: number;
};

const STAGES: OrderStage[] = ["new", "paid", "delivering", "delivered"];

/** The two channels an owner compares; shown even in a month one of them sold nothing. */
const MAIN_SOURCES = ["web", "messenger"];

/** "2026-11" for a moment in November 2026, read in the browser's own time zone. */
export function monthKeyOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** The month before or after a "YYYY-MM" key. */
export function shiftMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const date = new Date(year, month - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** Who placed an order: the account, else the phone number without the 976 prefix. */
export function buyerKeyOf(order: MonthStatsOrder): string | null {
  const uid = String(order.auth?.uid ?? "").trim();
  if (uid) return `uid:${uid}`;
  let digits = String(order.customer?.phoneNumber ?? "").replace(/\D/g, "");
  if (digits.length > 8 && digits.startsWith("976")) digits = digits.slice(3);
  return digits ? `tel:${digits}` : null;
}

/** Ties go website first, then Messenger, then anything else. */
const sourceRank = (source: string) => {
  const rank = MAIN_SOURCES.indexOf(source);
  return rank === -1 ? MAIN_SOURCES.length : rank;
};

const isPaid = (order: MonthStatsOrder) => Boolean(order.status) && order.status !== "new";

export function computeOrderMonthStats(orders: MonthStatsOrder[], monthKey: string): OrderMonthStats {
  const inMonth: MonthStatsOrder[] = [];
  let unpaidOrders = 0;
  const byStatus: Record<OrderStage, number> = { new: 0, paid: 0, delivering: 0, delivered: 0 };
  const sources = new Map<string, SourceStats>(
    MAIN_SOURCES.map((source) => [source, { source, created: 0, paid: 0, revenue: 0 }]),
  );
  // Paid orders per buyer up to the end of the month, and the month of each buyer's
  // first one. Later orders are left out, so a past month reads the same tomorrow.
  const countToDate = new Map<string, number>();
  const firstMonth = new Map<string, string>();

  for (const order of orders) {
    const key = monthKeyOf(order.createdAt);
    if (!key || key > monthKey) continue;
    if (key === monthKey) {
      const stage = (STAGES as string[]).includes(order.status) ? (order.status as OrderStage) : "new";
      byStatus[stage]++;
      const source = String(order.source || "web");
      const entry = sources.get(source) ?? { source, created: 0, paid: 0, revenue: 0 };
      entry.created++;
      if (isPaid(order)) {
        entry.paid++;
        entry.revenue += Number(order.totals?.grandTotal ?? 0) || 0;
      }
      sources.set(source, entry);
    }
    if (!isPaid(order)) {
      if (key === monthKey) unpaidOrders++;
      continue;
    }
    if (key === monthKey) inMonth.push(order);
    const buyer = buyerKeyOf(order);
    if (!buyer) continue;
    countToDate.set(buyer, (countToDate.get(buyer) ?? 0) + 1);
    const seen = firstMonth.get(buyer);
    if (!seen || key < seen) firstMonth.set(buyer, key);
  }

  const perBuyer = new Map<string, number>();
  let unidentifiedOrders = 0;
  for (const order of inMonth) {
    const buyer = buyerKeyOf(order);
    if (!buyer) {
      unidentifiedOrders++;
      continue;
    }
    perBuyer.set(buyer, (perBuyer.get(buyer) ?? 0) + 1);
  }

  const totals = inMonth.map((order) => Number(order.totals?.grandTotal ?? 0) || 0);
  const revenue = totals.reduce((sum, value) => sum + value, 0);
  const sorted = [...totals].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianOrderValue =
    sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);

  const buyers = [...perBuyer.keys()];
  return {
    orders: inMonth.length,
    unpaidOrders,
    revenue,
    averageOrderValue: inMonth.length ? Math.round(revenue / inMonth.length) : 0,
    medianOrderValue,
    buyers: buyers.length,
    newBuyers: buyers.filter((buyer) => firstMonth.get(buyer) === monthKey).length,
    repeatBuyersInMonth: [...perBuyer.values()].filter((count) => count >= 2).length,
    repeatBuyersOverall: buyers.filter((buyer) => (countToDate.get(buyer) ?? 0) >= 2).length,
    unidentifiedOrders,
    byStatus,
    bySource: [...sources.values()]
      .filter((entry) => entry.created > 0 || MAIN_SOURCES.includes(entry.source))
      .sort((a, b) => b.created - a.created || sourceRank(a.source) - sourceRank(b.source)),
  };
}
