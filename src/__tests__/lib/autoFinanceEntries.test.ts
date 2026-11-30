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
