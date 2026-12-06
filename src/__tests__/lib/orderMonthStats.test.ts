import { describe, it, expect } from "vitest";
import {
  buyerKeyOf,
  computeOrderMonthStats,
  monthKeyOf,
  shiftMonthKey,
  type MonthStatsOrder,
} from "../../lib/orderMonthStats";

// Mid-month, midday local time: the month never depends on the test machine's zone.
const at = (month: string, day: number) => new Date(`${month}-${String(day).padStart(2, "0")}T12:00:00`).toISOString();

const order = (over: Partial<MonthStatsOrder> & { uid?: string; phone?: string; total?: number }): MonthStatsOrder => ({
  source: over.source,
  status: over.status ?? "paid",
  createdAt: over.createdAt ?? at("2026-11", 10),
  auth: { uid: over.uid ?? "" },
  customer: { phoneNumber: over.phone ?? "" },
  totals: { grandTotal: over.total ?? 10000 },
});

describe("monthKeyOf / shiftMonthKey", () => {
  it("reads the month of a timestamp", () => {
    expect(monthKeyOf(at("2026-11", 15))).toBe("2026-11");
    expect(monthKeyOf(null)).toBeNull();
    expect(monthKeyOf("nonsense")).toBeNull();
  });

  it("steps across a year boundary", () => {
    expect(shiftMonthKey("2026-01", -1)).toBe("2025-12");
    expect(shiftMonthKey("2026-12", 1)).toBe("2027-01");
  });
});

describe("buyerKeyOf", () => {
  it("prefers the account, then the phone without its country code", () => {
    expect(buyerKeyOf(order({ uid: "u1", phone: "99112233" }))).toBe("uid:u1");
    expect(buyerKeyOf(order({ phone: "+976 9911-2233" }))).toBe("tel:99112233");
    expect(buyerKeyOf(order({ phone: "99112233" }))).toBe("tel:99112233");
    expect(buyerKeyOf(order({}))).toBeNull();
  });
});

describe("computeOrderMonthStats", () => {
  it("counts buyers, repeat buyers and the average over paid orders only", () => {
    const stats = computeOrderMonthStats(
      [
        order({ uid: "a", total: 20000 }),
        order({ uid: "a", total: 40000, status: "delivered" }),
        order({ phone: "88001122", total: 30000, status: "delivering" }),
        order({ phone: "97688001122", total: 10000 }), // same guest, written with 976
        order({ uid: "b", total: 50000 }),
        order({ uid: "c", total: 99999, status: "new" }), // unpaid: left out
        order({ total: 10000 }), // nobody to tie it to
      ],
      "2026-11",
    );

    expect(stats.orders).toBe(6);
    expect(stats.unpaidOrders).toBe(1);
    expect(stats.revenue).toBe(160000);
    expect(stats.averageOrderValue).toBe(26667);
    expect(stats.medianOrderValue).toBe(25000);
    expect(stats.buyers).toBe(3);
    expect(stats.repeatBuyersInMonth).toBe(2);
    expect(stats.unidentifiedOrders).toBe(1);
  });

  it("separates new buyers from returning ones and ignores later months", () => {
    const stats = computeOrderMonthStats(
      [
        order({ uid: "old", createdAt: at("2026-09", 5) }),
        order({ uid: "old" }),
        order({ uid: "fresh" }),
        order({ uid: "fresh", createdAt: at("2026-12", 2) }), // after the month: not counted
      ],
      "2026-11",
    );

    expect(stats.buyers).toBe(2);
    expect(stats.newBuyers).toBe(1);
    expect(stats.repeatBuyersInMonth).toBe(0);
    expect(stats.repeatBuyersOverall).toBe(1);
  });

  it("returns zeros for a month without orders", () => {
    const stats = computeOrderMonthStats([order({ uid: "a" })], "2026-10");
    expect(stats).toMatchObject({ orders: 0, buyers: 0, averageOrderValue: 0, medianOrderValue: 0 });
    expect(stats.byStatus).toEqual({ new: 0, paid: 0, delivering: 0, delivered: 0 });
    expect(stats.bySource.map((s) => s.source)).toEqual(["web", "messenger"]);
  });

  it("splits the month's orders by status and by channel", () => {
    const stats = computeOrderMonthStats(
      [
        order({ uid: "a", status: "new", source: "web" }),
        order({ uid: "a", status: "paid", source: "web", total: 20000 }),
        order({ uid: "b", status: "delivered", source: "web", total: 30000 }),
        order({ phone: "99001122", status: "delivering", source: "messenger", total: 15000 }),
        order({ phone: "99001133", status: "new", source: "messenger" }),
        order({ phone: "99001144", status: "delivered", source: "instagram", total: 5000 }),
        order({ uid: "c", status: "paid", total: 7000 }), // no source: a site checkout
        order({ uid: "d", status: "delivered", source: "messenger", createdAt: at("2026-10", 3) }), // other month
      ],
      "2026-11",
    );

    expect(stats.byStatus).toEqual({ new: 2, paid: 2, delivering: 1, delivered: 2 });
    expect(stats.bySource).toEqual([
      { source: "web", created: 4, paid: 3, revenue: 57000 },
      { source: "messenger", created: 2, paid: 1, revenue: 15000 },
      { source: "instagram", created: 1, paid: 1, revenue: 5000 },
    ]);
  });
});
