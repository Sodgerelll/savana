import { describe, expect, it } from "vitest";
import {
  DEFAULT_FINANCE_CATEGORIES,
  categoryNames,
  incomeCategoryLabel,
  normalizeFinanceCategories,
} from "../../lib/accounting/financeCategories";

describe("normalizeFinanceCategories", () => {
  it("falls back to the defaults when nothing is stored", () => {
    expect(normalizeFinanceCategories(undefined)).toEqual(DEFAULT_FINANCE_CATEGORIES);
    expect(normalizeFinanceCategories({ income: "x" }).income).toEqual(DEFAULT_FINANCE_CATEGORIES.income);
  });

  it("keeps the stored order and puts back any system category that went missing", () => {
    const lists = normalizeFinanceCategories({
      income: [
        { id: "cash", mn: "Касс", en: "Cash register" },
        { id: "website", mn: "Вэбсайт", en: "Website" },
      ],
      expense: [{ id: "rent", mn: "Түрээс", en: "Rent" }],
    });
    expect(lists.income.slice(0, 2).map((c) => c.id)).toEqual(["cash", "website"]);
    const systemIds = DEFAULT_FINANCE_CATEGORIES.income.filter((c) => c.system).map((c) => c.id);
    for (const id of systemIds) expect(lists.income.find((c) => c.id === id)?.system).toBe(true);
    expect(lists.expense).toEqual([{ id: "rent", mn: "Түрээс", en: "Rent" }]);
  });

  it("drops malformed and duplicate items and ignores a stored system flag", () => {
    const lists = normalizeFinanceCategories({
      expense: [
        { id: "a", mn: "А", en: "" },
        { id: "a", mn: "Давхар", en: "Dup" },
        { id: "", mn: "Нэргүй" },
        { id: "b", mn: "Б", en: "B", system: true },
        null,
      ],
    });
    expect(lists.expense).toEqual([
      { id: "a", mn: "А", en: "А" },
      { id: "b", mn: "Б", en: "B" },
    ]);
  });
});

describe("category lookups", () => {
  it("lists names in the admin's language", () => {
    const lists = { income: [{ id: "x", mn: "Икс", en: "Ex" }], expense: [] };
    expect(categoryNames(lists, "income", true)).toEqual(["Икс"]);
    expect(categoryNames(lists, "income", false)).toEqual(["Ex"]);
  });

  it("labels automatic income from the managed list", () => {
    const lists = normalizeFinanceCategories({ income: [{ id: "website", mn: "Сайт", en: "Site" }] });
    expect(incomeCategoryLabel("website", lists)).toEqual({ mn: "Сайт", en: "Site" });
    expect(incomeCategoryLabel("phone")).toEqual({ mn: "77770081 утас", en: "77770081 phone" });
  });
});
