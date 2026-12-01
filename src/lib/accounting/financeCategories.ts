// The finance ledger's income and expense categories (Санхүү → Орлого/Зарлага).
//
// One list, shared by the manual entry form and by the rows derived automatically from the
// journal, so an automatic web-order income and a hand-entered one land in the same bucket
// in the reports. The admin edits the lists (stored in Firestore, see
// lib/financeCategorySettings.ts); the defaults below apply until they do.

export interface FinanceCategory {
  /** Stable key. Entries store the category's name, not this id. */
  id: string;
  mn: string;
  en: string;
  /** Automatic sales post to it, so it cannot be removed from the list. */
  system?: boolean;
}

export interface FinanceCategoryLists {
  income: FinanceCategory[];
  expense: FinanceCategory[];
}

/** The lists used until an admin saves their own (Санхүү → Ангилал удирдах). */
export const DEFAULT_FINANCE_CATEGORIES: FinanceCategoryLists = {
  income: [
    { id: "website", mn: "Вэбсайт", en: "Website", system: true },
    { id: "facebook", mn: "Facebook чат", en: "Facebook chat", system: true },
    { id: "instagram", mn: "Instagram чат", en: "Instagram chat", system: true },
    { id: "phone", mn: "77770081 утас", en: "77770081 phone", system: true },
    { id: "agent", mn: "Гэрээт борлуулагч", en: "Contract sales agent", system: true },
    { id: "factoryStore", mn: "Үйлдвэрийн дэлгүүр", en: "Factory store", system: true },
    { id: "director", mn: "Захирал", en: "Director" },
    { id: "grant", mn: "Тэтгэлэг", en: "Grant" },
    { id: "loan", mn: "Зээл", en: "Loan" },
    { id: "investment", mn: "Хөрөнгө оруулалт", en: "Investment" },
    { id: "cash", mn: "Касс", en: "Cash register" },
    { id: "other", mn: "Бусад", en: "Other", system: true },
  ],
  expense: [
    { id: "salary", mn: "Цалин", en: "Salary" },
    { id: "socialInsurance", mn: "НДШ", en: "Social insurance" },
    { id: "corporateTax", mn: "ААНОАТ", en: "Corporate income tax" },
    { id: "vat", mn: "НӨАТ", en: "VAT" },
    { id: "tax", mn: "Татвар", en: "Tax" },
    { id: "rent", mn: "Түрээс", en: "Rent" },
    { id: "buildingFee", mn: "СӨХ", en: "Building association fee" },
    { id: "waterHeating", mn: "Ус дулааны төлбөр", en: "Water & heating" },
    { id: "electricity", mn: "Цахилгааны төлбөр", en: "Electricity" },
    { id: "phoneBill", mn: "Утасны төлбөр", en: "Phone bill" },
    { id: "internetBill", mn: "Интернетийн төлбөр", en: "Internet bill" },
    { id: "loanRepayment", mn: "Зээлийн төлбөр", en: "Loan repayment" },
    { id: "savings", mn: "Хуримтлал", en: "Savings" },
    { id: "directorExpenses", mn: "Захирлын зардал", en: "Director expenses" },
    { id: "events", mn: "Баяр ёслол", en: "Holidays & events" },
    { id: "eatingOut", mn: "Гадуур хоол идэх", en: "Eating out" },
    { id: "food", mn: "Хүнсний зардал", en: "Food expenses" },
    { id: "rawMaterials", mn: "Түүхий эдийн зардал", en: "Raw materials" },
    { id: "disposables", mn: "1 удаагийн хэрэгсэл", en: "Disposable supplies" },
    { id: "household", mn: "Ахуйн хэрэгсэл", en: "Household supplies" },
    { id: "packaging", mn: "Сав баглаа боодол", en: "Packaging" },
    { id: "stationery", mn: "Бичиг хэрэг", en: "Stationery" },
    { id: "equipment", mn: "Тоног төхөөрөмж", en: "Equipment" },
    { id: "furniture", mn: "Эд хогшил", en: "Furniture & fixtures" },
    { id: "cashRegister", mn: "Касс", en: "Cash register" },
    { id: "repairs", mn: "Засвар үйлчилгээ", en: "Repairs & maintenance" },
    { id: "transport", mn: "Тээврийн зардал", en: "Transport" },
    { id: "other", mn: "Бусад", en: "Other" },
  ],
};

export const INCOME_CATEGORIES_MN = DEFAULT_FINANCE_CATEGORIES.income.map((c) => c.mn);
export const INCOME_CATEGORIES_EN = DEFAULT_FINANCE_CATEGORIES.income.map((c) => c.en);
export const EXPENSE_CATEGORIES_MN = DEFAULT_FINANCE_CATEGORIES.expense.map((c) => c.mn);
export const EXPENSE_CATEGORIES_EN = DEFAULT_FINANCE_CATEGORIES.expense.map((c) => c.en);

function cleanCategory(value: unknown): FinanceCategory | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const mn = typeof raw.mn === "string" ? raw.mn.trim() : "";
  const en = typeof raw.en === "string" ? raw.en.trim() : "";
  if (!id || (!mn && !en)) return null;
  return { id, mn: mn || en, en: en || mn };
}

function normalizeList(value: unknown, defaults: FinanceCategory[]): FinanceCategory[] {
  if (!Array.isArray(value)) return defaults;
  const seen = new Set<string>();
  const list: FinanceCategory[] = [];
  for (const item of value) {
    const category = cleanCategory(item);
    if (!category || seen.has(category.id)) continue;
    seen.add(category.id);
    list.push(category);
  }
  // The system flag comes from the code, never from the stored data, and a system
  // category that went missing is put back so automatic sales always have their bucket.
  const systemById = new Map(defaults.filter((c) => c.system).map((c) => [c.id, c]));
  const merged = list.map((c) => (systemById.has(c.id) ? { ...c, system: true } : c));
  for (const [id, category] of systemById) {
    if (!seen.has(id)) merged.push(category);
  }
  return merged;
}

/** Stored (possibly missing or malformed) lists → usable lists. */
export function normalizeFinanceCategories(value: unknown): FinanceCategoryLists {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    income: normalizeList(raw.income, DEFAULT_FINANCE_CATEGORIES.income),
    expense: normalizeList(raw.expense, DEFAULT_FINANCE_CATEGORIES.expense),
  };
}

/** The category names a picker offers, in the admin's language. */
export function categoryNames(lists: FinanceCategoryLists, type: "income" | "expense", mn: boolean): string[] {
  return lists[type].map((c) => (mn ? c.mn : c.en));
}

/** The income categories sales are booked under automatically. */
export type IncomeChannel = "website" | "facebook" | "instagram" | "phone" | "agent" | "factoryStore" | "other";

/** Each channel's category id is the channel name itself. */
export function incomeCategoryLabel(
  channel: IncomeChannel,
  lists: FinanceCategoryLists = DEFAULT_FINANCE_CATEGORIES,
): { mn: string; en: string } {
  const category =
    lists.income.find((c) => c.id === channel) ??
    DEFAULT_FINANCE_CATEGORIES.income.find((c) => c.id === channel)!;
  return { mn: category.mn, en: category.en };
}

/**
 * Where an order (`OrderSource`) or a sale (`SaleChannel`) came from, as an income category.
 * Chat orders carry `messenger`/`instagram`, the website widget `web`.
 */
export function incomeChannelOf(channel: string | null | undefined): IncomeChannel {
  switch (channel) {
    case "web":
      return "website";
    case "messenger":
    case "facebook":
      return "facebook";
    case "instagram":
      return "instagram";
    case "phone":
      return "phone";
    case "store":
    case "walk_in":
      return "factoryStore";
    default:
      // email, fair, other — and gift/own-use, which post no revenue anyway.
      return "other";
  }
}
