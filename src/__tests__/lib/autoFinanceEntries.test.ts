import { describe, expect, it } from "vitest";
import { deriveAutoFinanceEntries } from "../../lib/accounting/autoFinanceEntries";
import { ACCOUNT_CODES } from "../../lib/accounting/chartOfAccounts";
import { INCOME_CATEGORIES_MN } from "../../lib/accounting/financeCategories";
import type { JournalEntryRecord } from "../../lib/accounting/journalQueries";

function revenueEntry(sourceType: string, sourceId: string, accountCode: string, amount = 10000): JournalEntryRecord {
  return {
    id: `je-${sourceType}-${sourceId}`,
    entryNumber: "JE-1",
    date: "2026-11-30",
    sourceType: sourceType as JournalEntryRecord["sourceType"],
    sourceId,
    sourceNumber: sourceId,
    description: "",
    lines: [
      { accountCode: ACCOUNT_CODES.CASH, debit: amount, credit: 0 } as any,
      { accountCode, debit: 0, credit: amount } as any,
    ],
    totalAmount: amount,
    currency: "MNT",
    reversalOf: null,
    createdBy: "",
    createdByName: "",
    createdAt: null,
  };
}

const categoryOf = (entry: JournalEntryRecord, sources?: Parameters<typeof deriveAutoFinanceEntries>[1]) =>
  deriveAutoFinanceEntries([entry], sources)[0]?.category;

describe("deriveAutoFinanceEntries — income categories by sales channel", () => {
  const sources = {
    orders: [
      { id: "o-web", source: "web" },
      { id: "o-fb", source: "messenger" },
      { id: "o-ig", source: "instagram" },
    ],
    sales: [
      { id: "s-store", channel: "store" },
      { id: "s-phone", channel: "phone" },
      { id: "s-fb", channel: "facebook" },
      { id: "s-ig", channel: "instagram" },
      { id: "s-fair", channel: "fair" },
    ],
  };

  it("files orders by where they were placed", () => {
    expect(categoryOf(revenueEntry("order", "o-web", ACCOUNT_CODES.REVENUE_ONLINE), sources)).toBe("Вэбсайт");
    expect(categoryOf(revenueEntry("order", "o-fb", ACCOUNT_CODES.REVENUE_ONLINE), sources)).toBe("Facebook чат");
    expect(categoryOf(revenueEntry("order", "o-ig", ACCOUNT_CODES.REVENUE_ONLINE), sources)).toBe("Instagram чат");
    // An order not loaded (yet) is a storefront checkout by default.
    expect(categoryOf(revenueEntry("order", "unknown", ACCOUNT_CODES.REVENUE_ONLINE), sources)).toBe("Вэбсайт");
  });

  it("files sales by their channel", () => {
    expect(categoryOf(revenueEntry("sale", "s-store", ACCOUNT_CODES.REVENUE_DIRECT), sources)).toBe("Үйлдвэрийн дэлгүүр");
    expect(categoryOf(revenueEntry("sale", "s-phone", ACCOUNT_CODES.REVENUE_DIRECT), sources)).toBe("77770081 утас");
    expect(categoryOf(revenueEntry("sale", "s-fb", ACCOUNT_CODES.REVENUE_DIRECT), sources)).toBe("Facebook чат");
    expect(categoryOf(revenueEntry("sale", "s-ig", ACCOUNT_CODES.REVENUE_DIRECT), sources)).toBe("Instagram чат");
    expect(categoryOf(revenueEntry("sale", "s-fair", ACCOUNT_CODES.REVENUE_DIRECT), sources)).toBe("Бусад");
  });

  it("files reseller transfers, partner transactions and counter sales", () => {
    expect(categoryOf(revenueEntry("transfer", "t1", ACCOUNT_CODES.REVENUE_WHOLESALE))).toBe("Гэрээт борлуулагч");
    expect(categoryOf(revenueEntry("customerTransaction", "c1", ACCOUNT_CODES.REVENUE_WHOLESALE))).toBe("Гэрээт борлуулагч");
    expect(categoryOf(revenueEntry("directSale", "d1", ACCOUNT_CODES.REVENUE_DIRECT))).toBe("Үйлдвэрийн дэлгүүр");
  });

  it("only ever uses categories from the income list (or the reversal label)", () => {
    const entries = [
      revenueEntry("order", "o-web", ACCOUNT_CODES.REVENUE_ONLINE),
      revenueEntry("sale", "s-phone", ACCOUNT_CODES.REVENUE_DIRECT),
      revenueEntry("transfer", "t1", ACCOUNT_CODES.REVENUE_WHOLESALE),
      revenueEntry("directSale", "d1", ACCOUNT_CODES.REVENUE_DIRECT),
    ];
    for (const row of deriveAutoFinanceEntries(entries, sources)) {
      expect(INCOME_CATEGORIES_MN).toContain(row.category);
    }
  });
});

describe("deriveAutoFinanceEntries — contract sellers count only the money received", () => {
  const C = ACCOUNT_CODES;
  function entry(
    id: string,
    sourceType: string,
    sourceId: string,
    lines: Array<[string, number, number]>,
    extra: Partial<JournalEntryRecord> = {},
  ): JournalEntryRecord {
    return {
      ...revenueEntry(sourceType, sourceId, C.REVENUE_WHOLESALE),
      id,
      description: id,
      lines: lines.map(([accountCode, debit, credit]) => ({ accountCode, debit, credit }) as any),
      ...extra,
    };
  }

  it("an unpaid transfer to a seller is not income", () => {
    const rows = deriveAutoFinanceEntries([
      entry("delivery", "customerTransaction", "d1", [[C.AR, 500000, 0], [C.REVENUE_WHOLESALE, 0, 500000]]),
    ]);
    expect(rows).toEqual([]);
  });

  it("a transfer partly paid up front shows only the paid part", () => {
    const rows = deriveAutoFinanceEntries([
      entry("delivery", "customerTransaction", "d1", [
        [C.CASH, 100000, 0],
        [C.AR, 400000, 0],
        [C.REVENUE_WHOLESALE, 0, 500000],
      ]),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "income", amount: 100000, category: "Гэрээт борлуулагч" });
  });

  it("a recorded seller sale shows its paid amount; the discount and returns do not show", () => {
    const rows = deriveAutoFinanceEntries([
      entry("settle", "customerTransaction", "s1", [
        [C.BANK, 270000, 0],
        [C.SALES_RETURNS, 30000, 0],
        [C.AR, 0, 300000],
      ]),
      entry("return", "customerTransaction", "r1", [[C.SALES_RETURNS, 200000, 0], [C.AR, 0, 200000]]),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "income", amount: 270000 });
  });

  it("a payment recorded through the edit path counts only the new money", () => {
    const rows = deriveAutoFinanceEntries([
      entry("reversal", "customerTransaction", "d1", [
        [C.REVENUE_WHOLESALE, 500000, 0],
        [C.CASH, 0, 100000],
        [C.AR, 0, 400000],
      ], { reversalOf: "old", date: "2026-12-01" }),
      entry("repost", "customerTransaction", "d1", [
        [C.CASH, 250000, 0],
        [C.AR, 250000, 0],
        [C.REVENUE_WHOLESALE, 0, 500000],
      ], { date: "2026-12-01" }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "income", amount: 150000, date: "2026-12-01", note: "repost" });
  });

  it("a deleted seller sale shows its money going back out as a reversal", () => {
    const rows = deriveAutoFinanceEntries([
      entry("undo", "customerTransaction", "s1", [[C.AR, 270000, 0], [C.CASH, 0, 270000]], { reversalOf: "x" }),
    ]);
    expect(rows[0]).toMatchObject({ type: "expense", amount: 270000, category: "Цуцлалт" });
  });

  it("a payment from the transfers module is income", () => {
    const rows = deriveAutoFinanceEntries([
      entry("pay", "payment", "p1", [[C.CASH, 80000, 0], [C.AR, 0, 80000]]),
    ]);
    expect(rows[0]).toMatchObject({ type: "income", amount: 80000, category: "Гэрээт борлуулагч" });
  });

  it("other channels still book revenue as before", () => {
    const rows = deriveAutoFinanceEntries([
      entry("sale", "sale", "x", [[C.CASH, 50000, 0], [C.REVENUE_DIRECT, 0, 50000]]),
    ]);
    expect(rows[0]).toMatchObject({ type: "income", amount: 50000 });
  });
});
