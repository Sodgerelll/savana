import { ACCOUNT_CODES } from "./chartOfAccounts";
import type { JournalEntryRecord } from "./journalQueries";
import { incomeCategoryLabel, incomeChannelOf, type FinanceCategoryLists, type IncomeChannel } from "./financeCategories";

/**
 * A display-only income/expense row derived from a posted journal entry, so
 * the finance calendar/ledger windows show automated sales alongside manual
 * financeEntries records. These never exist in the financeEntries collection —
 * they are recomputed from journalEntries on every render and cannot be
 * edited or deleted from the ledger UI.
 */
export interface AutoFinanceEntry {
  id: string;
  type: "income" | "expense";
  amount: number;
  category: string;
  categoryEn: string;
  note: string;
  /** Business date, YYYY-MM-DD. */
  date: string;
  sourceType: string;
  auto: true;
  /**
   * Profit-and-loss only — no money moved (depreciation, a disposal's gain or loss). The
   * cashflow report leaves these rows out.
   */
  nonCash?: true;
}

/**
 * Fixed-asset lines that belong in profit and loss but never touch cash: depreciation is a
 * cost, and a disposal's gain or loss is the difference to the asset's carrying amount (the
 * proceeds themselves are cash, the gain on them is not).
 */
const NON_CASH_PNL: Record<string, { type: "income" | "expense"; mn: string; en: string }> = {
  [ACCOUNT_CODES.DEPRECIATION_EXPENSE]: { type: "expense", mn: "Элэгдэл", en: "Depreciation" },
  [ACCOUNT_CODES.GAIN_ON_ASSET_DISPOSAL]: { type: "income", mn: "Үндсэн хөрөнгө хассаны олз", en: "Gain on asset disposal" },
  [ACCOUNT_CODES.LOSS_ON_ASSET_DISPOSAL]: { type: "expense", mn: "Үндсэн хөрөнгө хассаны гарз", en: "Loss on asset disposal" },
};

/** Revenue accounts and the income category used when the source document says no more. */
const REVENUE_FALLBACK: Record<string, IncomeChannel> = {
  [ACCOUNT_CODES.REVENUE_ONLINE]: "website",
  [ACCOUNT_CODES.REVENUE_WHOLESALE]: "agent",
  [ACCOUNT_CODES.REVENUE_DIRECT]: "other",
};

/** The documents a revenue entry points back to, so its income is filed by sales channel. */
export interface IncomeSources {
  orders?: ReadonlyArray<{ id: string; source?: string | null }> | null;
  sales?: ReadonlyArray<{ id: string; channel?: string | null }> | null;
  /** The admin-managed category lists the income rows take their labels from. */
  categories?: FinanceCategoryLists;
}

type ChannelResolver = (entry: JournalEntryRecord, accountCode: string) => IncomeChannel;

function channelResolver(sources: IncomeSources | undefined): ChannelResolver {
  const orderSource = new Map((sources?.orders ?? []).map((o) => [o.id, o.source ?? null]));
  const saleChannel = new Map((sources?.sales ?? []).map((s) => [s.id, s.channel ?? null]));

  return (entry, accountCode) => {
    switch (entry.sourceType) {
      case "order":
        // Storefront checkouts and chat orders (source messenger/instagram) share this collection.
        return orderSource.has(entry.sourceId) ? incomeChannelOf(orderSource.get(entry.sourceId)) : "website";
      case "sale":
        return saleChannel.has(entry.sourceId) ? incomeChannelOf(saleChannel.get(entry.sourceId)) : "other";
      case "transfer":
      case "customerTransaction":
        // Goods handed to resellers and partner customers, settled at their price.
        return "agent";
      case "directSale":
        // The quick counter sale — one product sold on the spot.
        return "factoryStore";
      default:
        return REVENUE_FALLBACK[accountCode] ?? "other";
    }
  };
}

/**
 * Journal sources that belong to contract sellers (гэрээт борлуулагч): goods handed over on
 * account and the money they later pay for them. Their revenue is booked the day the goods
 * are transferred — long before the seller has sold anything — so in the income/expense
 * ledger they are shown on what was actually received instead: only the money that landed
 * in a cash/bank account ("Төлсөн дүн"). The transferred value, returns and discounts stay
 * in the journal and the trial balance but produce no ledger row here.
 */
const SELLER_SOURCES = new Set(["customerTransaction", "transfer", "payment"]);

/** Accounts money is received into (cash, bank, payment-gateway clearing). */
const MONEY_ACCOUNTS = new Set<string>([ACCOUNT_CODES.CASH, ACCOUNT_CODES.BANK, ACCOUNT_CODES.CLEARING]);

function entryDate(entry: JournalEntryRecord): string | null {
  const raw = entry.date ?? entry.createdAt;
  if (!raw) return null;
  const day = String(raw).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/**
 * Converts posted journal entries into simple income/expense ledger rows:
 * - net credit on a revenue account (4100/4200/4300) → income row
 * - net debit on sales returns (4910) → expense row ("Буцаалт")
 * - depreciation (5200) and fixed-asset disposal gain/loss (4950/5950) → non-cash rows
 * - contract-seller sources (see SELLER_SOURCES) → only the money received, as income
 *   ("Гэрээт борлуулагч"); their revenue, returns and discounts are left out
 * Reversal entries naturally produce the mirrored row, so a cancelled sale
 * shows up as a matching expense line rather than silently disappearing.
 * COGS / inventory / VAT movements are intentionally skipped — they belong to
 * the trial balance, not the cash-style ledger.
 */
export function deriveAutoFinanceEntries(
  journalEntries: JournalEntryRecord[],
  sources?: IncomeSources,
): AutoFinanceEntry[] {
  const rows: AutoFinanceEntry[] = [];
  const channelOf = channelResolver(sources);

  // Seller money, netted per source document and day: editing a transaction (recording a
  // payment included) reverses its entry and posts a new one on the same day, and only the
  // difference between the two is money that actually moved.
  const sellerCash = new Map<string, { sourceType: string; sourceId: string; date: string; net: number; note: string }>();

  for (const entry of journalEntries) {
    const date = entryDate(entry);
    if (!date) continue;

    if (SELLER_SOURCES.has(entry.sourceType)) {
      let net = 0;
      for (const line of entry.lines) {
        if (MONEY_ACCOUNTS.has(line.accountCode)) net += line.debit - line.credit;
      }
      if (net === 0) continue;
      const key = `${entry.sourceType}:${entry.sourceId}:${date}`;
      const bucket = sellerCash.get(key) ?? { sourceType: entry.sourceType, sourceId: entry.sourceId, date, net: 0, note: "" };
      bucket.net += net;
      // The entry that brought money in describes it best ("Төлбөр бүртгэсэн: …"); a
      // reversal's "хуучин бичилтийг цуцаллаа" only names what it cancels.
      if (!bucket.note || (net > 0 && !entry.reversalOf)) bucket.note = entry.description || entry.sourceNumber;
      sellerCash.set(key, bucket);
      continue;
    }

    for (const code of Object.keys(REVENUE_FALLBACK)) {
      let net = 0;
      for (const line of entry.lines) {
        if (line.accountCode === code) net += line.credit - line.debit;
      }
      if (net === 0) continue;
      const category = incomeCategoryLabel(channelOf(entry, code), sources?.categories);
      rows.push({
        id: `auto-${entry.id}-${code}`,
        type: net > 0 ? "income" : "expense",
        amount: Math.abs(net),
        category: net > 0 ? category.mn : "Цуцлалт",
        categoryEn: net > 0 ? category.en : "Reversal",
        note: entry.description || entry.sourceNumber,
        date,
        sourceType: entry.sourceType,
        auto: true,
      });
    }

    let returnsNet = 0;
    for (const line of entry.lines) {
      if (line.accountCode === ACCOUNT_CODES.SALES_RETURNS) returnsNet += line.debit - line.credit;
    }
    if (returnsNet !== 0) {
      rows.push({
        id: `auto-${entry.id}-${ACCOUNT_CODES.SALES_RETURNS}`,
        type: returnsNet > 0 ? "expense" : "income",
        amount: Math.abs(returnsNet),
        category: "Буцаалт",
        categoryEn: "Returns",
        note: entry.description || entry.sourceNumber,
        date,
        sourceType: entry.sourceType,
        auto: true,
      });
    }

    for (const [code, meta] of Object.entries(NON_CASH_PNL)) {
      let net = 0;
      for (const line of entry.lines) {
        if (line.accountCode === code) net += meta.type === "expense" ? line.debit - line.credit : line.credit - line.debit;
      }
      if (net === 0) continue;
      // A reversal flips the sign — show it on the opposite side rather than as a negative.
      const type = net > 0 ? meta.type : meta.type === "expense" ? "income" : "expense";
      rows.push({
        id: `auto-${entry.id}-${code}`,
        type,
        amount: Math.abs(net),
        category: net > 0 ? meta.mn : "Цуцлалт",
        categoryEn: net > 0 ? meta.en : "Reversal",
        note: entry.description || entry.sourceNumber,
        date,
        sourceType: entry.sourceType,
        auto: true,
        nonCash: true,
      });
    }
  }

  const sellerCategory = incomeCategoryLabel("agent", sources?.categories);
  for (const bucket of sellerCash.values()) {
    if (bucket.net === 0) continue;
    rows.push({
      id: `auto-${bucket.sourceType}-${bucket.sourceId}-${bucket.date}-cash`,
      type: bucket.net > 0 ? "income" : "expense",
      amount: Math.abs(bucket.net),
      category: bucket.net > 0 ? sellerCategory.mn : "Цуцлалт",
      categoryEn: bucket.net > 0 ? sellerCategory.en : "Reversal",
      note: bucket.note,
      date: bucket.date,
      sourceType: bucket.sourceType,
      auto: true,
    });
  }

  return rows;
}
