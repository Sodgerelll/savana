/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState } from "react";
import {
  AlertTriangle, ArrowRight, ArrowLeftRight, Users, TrendingUp, Wallet, Package, ShoppingBag,
  ChevronLeft, ChevronRight, UserCheck, Repeat, Receipt,
} from "lucide-react";
import type { AdminCtx } from "./adminShellTypes";
import { orderSourceLabel } from "./adminHelpers";
import { computeOrderMonthStats, monthKeyOf, shiftMonthKey } from "../../lib/orderMonthStats";

const MONTH_NAMES_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Whole-number share of a total; 0 when there is nothing to share. */
const percentOf = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

/**
 * The page's colours. Each tone has a bright `fill` for bars, dots and borders and a
 * darker `ink` for text: every ink reads at 4.5:1 or better on white and on its own
 * `soft` background, so small labels stay legible. The bright fills do not (#10b981
 * on white is 2.5:1), which is why no text is set in them.
 */
type Tone = "green" | "amber" | "blue" | "red" | "violet" | "cyan" | "pink" | "gray";
const TONES: Record<Tone, { fill: string; ink: string; soft: string; line: string }> = {
  green:  { fill: "#10b981", ink: "#047857", soft: "#ecfdf5", line: "#a7f3d0" },
  amber:  { fill: "#f59e0b", ink: "#a8500a", soft: "#fffbeb", line: "#fde68a" },
  blue:   { fill: "#3b82f6", ink: "#1d4ed8", soft: "#eff6ff", line: "#bfdbfe" },
  red:    { fill: "#ef4444", ink: "#b91c1c", soft: "#fef2f2", line: "#fecaca" },
  violet: { fill: "#8b5cf6", ink: "#6d28d9", soft: "#f5f3ff", line: "#ddd6fe" },
  cyan:   { fill: "#06b6d4", ink: "#0e7490", soft: "#ecfeff", line: "#a5f3fc" },
  pink:   { fill: "#ec4899", ink: "#be185d", soft: "#fdf2f8", line: "#fbcfe8" },
  gray:   { fill: "#9ca3af", ink: "#4b5563", soft: "#f9fafb", line: "#e5e7eb" },
};

const SOURCE_TONES: Record<string, Tone> = { web: "blue", messenger: "violet", instagram: "pink" };
const sourceTone = (source: string) => TONES[SOURCE_TONES[source] ?? "gray"];

/** "2026 оны 11-р сар" / "November 2026" for a "YYYY-MM" key. */
function monthLabel(monthKey: string, mn: boolean) {
  const [year, month] = monthKey.split("-").map(Number);
  return mn ? `${year} оны ${month}-р сар` : `${MONTH_NAMES_EN[month - 1]} ${year}`;
}

/* ── shared helpers ── */
const SectionLabel = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => (
  <div className="crm-ov-section" style={{ color: TONES[tone].ink, borderBottomColor: TONES[tone].line }}>
    {children}
  </div>
);

/** A data card's heading: icon, title, one line under it, and an optional link on the right. */
const CardHead = ({ icon, title, sub, subTone, action }: {
  icon: React.ReactNode; title: string; sub: string; subTone?: Tone; action?: React.ReactNode;
}) => (
  <div className="admin-data-card-head">
    <div className="crm-ov-card-title-wrap">
      <span className="crm-ov-card-icon">{icon}</span>
      <div>
        <h2 className="crm-ov-card-title">{title}</h2>
        <p className="crm-ov-card-sub" style={subTone ? { color: TONES[subTone].ink } : undefined}>{sub}</p>
      </div>
    </div>
    {action}
  </div>
);

/** A labelled share of a whole: "Label ……… 12 (40%)" over a bar. */
const ShareRow = ({ label, count, pct, tone }: { label: string; count: number; pct: number; tone: Tone }) => (
  <div className="crm-ov-share">
    <div className="crm-ov-share-head">
      <span>{label}</span>
      <strong style={{ color: TONES[tone].ink }}>{count} <small>({pct}%)</small></strong>
    </div>
    <div className="crm-ov-share-track">
      <div style={{ width: `${pct}%`, background: TONES[tone].fill }} />
    </div>
  </div>
);

const EmptyNote = ({ children }: { children: React.ReactNode }) => <p className="crm-ov-empty">{children}</p>;

const BalanceBar = ({ value, max }: { value: number; max: number }) => {
  const pct =
    max > 0
      ? value > 0
        ? Math.min(100, Math.max(1, Math.round((value / max) * 100)))
        : 0
      : value > 0
        ? 100
        : 0;
  const tone = TONES[pct > 66 ? "red" : pct > 33 ? "amber" : "green"];
  return (
    <div className="crm-ov-bar">
      <div className="crm-ov-bar-track">
        <div style={{ width: `${pct}%`, background: tone.fill }} />
      </div>
      <span className="crm-ov-bar-pct" style={{ color: tone.ink }}>
        {pct}%
      </span>
    </div>
  );
};

/* ── TX type badge ── */
const TX_TONE: Record<string, Tone> = { delivery: "blue", sale: "green", return: "red" };

export default function CrmOverviewPage({ ctx }: { ctx: AdminCtx }) {
  const {
    copy,
    language,
    customers,
    customerTransactions,
    orders,
    setActiveSection,
    formatStorePrice,
    formatAdminDateTime,
  } = ctx;

  const mn = language === "MN";

  /* ── dates ── */
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  /* ── selected month: drives every monthly figure below; balances stay as of today ── */
  const [selectedMonth, setSelectedMonth] = useState(thisMonth);
  const isCurrentMonth = selectedMonth === thisMonth;
  const selectedMonthLabel = monthLabel(selectedMonth, mn);

  /* ── customer metrics ── */
  const activeCustomers    = (customers as any[]).filter((c) => c.status === "active");
  const totalOutstanding   = (customers as any[]).reduce((s: number, c: any) => s + (c.outstandingBalance ?? 0), 0);
  const customersWithDebt  = (customers as any[])
    .filter((c) => (c.outstandingBalance ?? 0) > 0)
    .sort((a, b) => b.outstandingBalance - a.outstandingBalance);

  const topCustomers = (customers as any[])
    .filter((c) => (c.totalSales ?? 0) > 0)
    .sort((a, b) => b.totalSales - a.totalSales)
    .slice(0, 8);

  /* ── seller money flow: transferred = received + outstanding ── */
  const totalTransferredAmount = (customers as any[]).reduce((s: number, c: any) => s + (c.totalSales ?? 0), 0);
  const totalReceivedAmount    = (customers as any[]).reduce((s: number, c: any) => s + (c.totalPaid ?? 0), 0);
  const collectionRate = totalTransferredAmount > 0
    ? Math.round((totalReceivedAmount / totalTransferredAmount) * 100)
    : 0;

  /* ── transaction metrics ── */
  // "sale" records are wholesale allowances, not fresh revenue and not transfers — the
  // money they carry is the discount, already reflected in the customer aggregates above.
  const deliveryTx = (customerTransactions as any[]).filter((tx) => tx.type === "delivery");
  const saleTx = (customerTransactions as any[]).filter((tx) => tx.type === "sale");
  const sumTxItems = (txs: any[], pick: (it: any) => number) =>
    txs.reduce((s: number, tx: any) => s + tx.items.reduce((si: number, it: any) => si + pick(it), 0), 0);

  const todaySales = deliveryTx
    .filter((tx) => (tx.transactionDate ?? tx.createdAt ?? "").startsWith(todayStr))
    .reduce((s: number, tx: any) => s + (tx.totals?.grandTotal ?? 0), 0);

  const monthSales = deliveryTx
    .filter((tx) => (tx.transactionDate ?? tx.createdAt ?? "").startsWith(selectedMonth))
    .reduce((s: number, tx: any) => s + (tx.totals?.grandTotal ?? 0), 0);
  const monthTxCount = (customerTransactions as any[]).filter((tx) =>
    (tx.transactionDate ?? tx.createdAt ?? "").startsWith(selectedMonth),
  ).length;

  const transferredUnits = sumTxItems(deliveryTx, (it) => it.quantity ?? 0);
  const soldUnits =
    sumTxItems(deliveryTx, (it) => it.soldQuantity ?? 0) + sumTxItems(saleTx, (it) => it.quantity ?? 0);
  const remainingUnits = transferredUnits - soldUnits;

  const recentTx = (customerTransactions as any[])
    .slice()
    .sort((a, b) => ((b.transactionDate ?? b.createdAt ?? "") > (a.transactionDate ?? a.createdAt ?? "") ? 1 : -1))
    .slice(0, 6);

  /* ── online orders ── */
  const paidOrders       = (orders as any[]).filter((o) => o.status === "paid");
  const deliveringOrders = (orders as any[]).filter((o) => o.status === "delivering");
  const deliveredToday   = (orders as any[]).filter(
    (o) => o.status === "delivered" && (o.updatedAt ?? o.createdAt ?? "").startsWith(todayStr),
  );
  // Buyers, repeat buyers and order value for the selected month (paid orders only).
  const monthStats = useMemo(
    () => computeOrderMonthStats(orders as any[], selectedMonth),
    [orders, selectedMonth],
  );
  const monthCreatedOrders = monthStats.orders + monthStats.unpaidOrders;
  const monthChannelRevenue = monthStats.bySource.reduce((sum, entry) => sum + entry.revenue, 0);
  const orderStages = [
    { key: "new" as const,        label: mn ? "Төлбөр хүлээгдэж буй" : "Awaiting payment",                 tone: "gray" as Tone },
    { key: "paid" as const,       label: mn ? "Төлөгдсөн, хүргэлт хүлээгдэж буй" : "Paid, awaiting delivery", tone: "amber" as Tone },
    { key: "delivering" as const, label: mn ? "Хүргэлтэнд" : "Out for delivery",                          tone: "blue" as Tone },
    { key: "delivered" as const,  label: mn ? "Хүргэгдсэн" : "Delivered",                                 tone: "green" as Tone },
  ];

  // The first month with an order: the month picker goes no further back.
  const firstOrderMonth = useMemo(() => {
    let first = thisMonth;
    for (const o of orders as any[]) {
      const key = monthKeyOf(o.createdAt);
      if (key && key < first) first = key;
    }
    return first;
  }, [orders, thisMonth]);

  /* ── segments ── */
  const orgCount  = (customers as any[]).filter((c) => c.type === "organization").length;
  const indCount  = (customers as any[]).filter((c) => c.type === "individual").length;
  const segments: { label: string; count: number; tone: Tone }[] = [
    { label: mn ? "Байгууллага" : "Organization", count: orgCount, tone: "violet" },
    { label: mn ? "Хувь хүн"    : "Individual",   count: indCount, tone: "blue" },
  ];

  /* ── helpers ── */
  const navLink = (section: string, label: string) => (
    <button type="button" className="crm-ov-link" onClick={() => setActiveSection(section)}>
      {label} <ArrowRight size={14} />
    </button>
  );

  // A figure with nothing in it stays neutral; the tone only marks a figure that has something to say.
  // The tone's ink also colours the numbers in the line under the figure (see `num`), through --kpi-ink.
  const kpi = (icon: React.ReactNode, label: string, value: React.ReactNode, tone?: Tone, sub?: React.ReactNode) => (
    <div
      className="crm-ov-kpi"
      style={{ borderColor: tone ? TONES[tone].line : undefined, "--kpi-ink": tone ? TONES[tone].ink : undefined } as React.CSSProperties}
    >
      <div className="crm-ov-kpi-head">
        <span className="crm-ov-kpi-label">{label}</span>
        <span className="crm-ov-kpi-icon" style={{ color: tone ? TONES[tone].ink : undefined }}>{icon}</span>
      </div>
      <strong className="crm-ov-kpi-value" style={{ color: tone ? TONES[tone].ink : undefined }}>
        {value}
      </strong>
      {sub && <span className="crm-ov-kpi-sub">{sub}</span>}
    </div>
  );

  /**
   * A number inside a KPI's sub-line, set apart from the words around it: the card's own
   * colour by default, or a tone of its own where the number means something different
   * (paid green, unpaid amber). A zero is left neutral, since there is nothing to flag.
   */
  const num = (value: React.ReactNode, tone?: Tone, count?: number) => (
    <strong
      className="crm-ov-kpi-num"
      style={tone && count !== 0 ? { color: TONES[tone].ink } : undefined}
    >
      {value}
    </strong>
  );

  const txTypeBadge = (type: string) => {
    const tone = TONES[TX_TONE[type] ?? "gray"];
    const label = type === "delivery" ? (mn ? "Хүргэлт" : "Delivery")
      : type === "sale" ? (mn ? "Борлуулалт" : "Sale")
      : type === "return" ? (mn ? "Буцаалт" : "Return")
      : type;
    return (
      <span className="crm-ov-badge" style={{ background: tone.soft, color: tone.ink, borderColor: tone.line }}>
        {label}
      </span>
    );
  };

  const orderStatusBadge = (status: string) => {
    const map: Record<string, { tone: Tone; label: string }> = {
      paid:       { tone: "amber", label: mn ? "Төлөгдсөн" : "Paid" },
      delivering: { tone: "blue",  label: mn ? "Хүргэлтэнд" : "Delivering" },
    };
    const entry = map[status] ?? { tone: "gray" as Tone, label: status };
    const tone = TONES[entry.tone];
    return (
      <span className="crm-ov-badge crm-ov-order-badge" style={{ background: tone.soft, color: tone.ink, borderColor: tone.line }}>
        {entry.label}
      </span>
    );
  };

  return (
    <>
      <div className="admin-topbar">
        <div>
          <p className="admin-kicker">CRM</p>
          <h1>{mn ? "CRM overview" : "CRM overview"}</h1>
          <p>{mn ? "Харилцагч, борлуулалт, авлага, захиалгын нэгдсэн дүр зураг." : "Customer pipeline, sales, receivables, and order status at a glance."}</p>
        </div>
        <div className="finance-calendar-head crm-ov-month-nav">
          <button
            type="button"
            className="admin-icon-btn admin-icon-btn-neutral"
            onClick={() => setSelectedMonth(shiftMonthKey(selectedMonth, -1))}
            disabled={selectedMonth <= firstOrderMonth}
            title={mn ? "Өмнөх сар" : "Previous month"}
            aria-label={mn ? "Өмнөх сар" : "Previous month"}
          >
            <ChevronLeft size={16} />
          </button>
          <h2>{selectedMonthLabel}</h2>
          <button
            type="button"
            className="admin-icon-btn admin-icon-btn-neutral"
            onClick={() => setSelectedMonth(shiftMonthKey(selectedMonth, 1))}
            disabled={isCurrentMonth}
            title={mn ? "Дараах сар" : "Next month"}
            aria-label={mn ? "Дараах сар" : "Next month"}
          >
            <ChevronRight size={16} />
          </button>
          {!isCurrentMonth && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedMonth(thisMonth)}>
              {mn ? "Энэ сар" : "This month"}
            </button>
          )}
        </div>
      </div>

      {/* ── KPI row 1: seller money flow (transferred = received + outstanding) ── */}
      <SectionLabel tone="violet">
        {mn ? "Борлуулагчийн мөнгөн урсгал" : "Seller money flow"}
      </SectionLabel>
      <div className="admin-kpi-grid crm-ov-kpi-row">
        {kpi(<ArrowLeftRight size={18} />, mn ? "Борлуулагч руу шилжүүлсэн дүн" : "Transferred to sellers",
          formatStorePrice(totalTransferredAmount),
          totalTransferredAmount > 0 ? "violet" : undefined,
          <>{num(deliveryTx.length)} {mn ? "шилжүүлэг" : "transfers"} · {num(`${transferredUnits} ш`)}</>)}
        {kpi(<Wallet size={18} />, mn ? "Нийт авсан мөнгө" : "Total received",
          formatStorePrice(totalReceivedAmount),
          totalReceivedAmount > 0 ? "green" : undefined,
          mn
            ? <>Шилжүүлсэн дүнгийн {num(`${collectionRate}%`)} цугласан</>
            : <>{num(`${collectionRate}%`)} of transferred collected</>)}
        {kpi(<AlertTriangle size={18} />, copy.totalOutstanding, formatStorePrice(totalOutstanding),
          totalOutstanding > 0 ? "red" : undefined,
          customersWithDebt.length > 0
            ? <>{num(customersWithDebt.length)} {mn ? "харилцагч" : "customers"} · {mn ? "Шилжүүлсэн − Авсан" : "Transferred − Received"}</>
            : mn ? "Авлага байхгүй" : "No debt")}
      </div>

      {/* ── KPI row 2: sales activity ── */}
      <SectionLabel tone="green">
        {mn ? "Борлуулалтын идэвх" : "Sales activity"}
      </SectionLabel>
      <div className="admin-kpi-grid crm-ov-kpi-row">
        {kpi(<TrendingUp size={18} />, copy.txTodaySales, formatStorePrice(todaySales),
          todaySales > 0 ? "green" : undefined)}
        {kpi(<TrendingUp size={18} />,
          isCurrentMonth ? copy.txMonthSales : `${mn ? "Сарын борлуулалт" : "Month sales"} · ${selectedMonthLabel}`,
          formatStorePrice(monthSales),
          monthSales > 0 ? "green" : undefined,
          <>{num(monthTxCount)} {mn ? "гүйлгээ" : "transactions"}</>)}
        {kpi(<Package size={18} />, mn ? "Борлуулагч дахь үлдэгдэл" : "Remaining at sellers", `${remainingUnits} ш`,
          remainingUnits > 0 ? "amber" : undefined,
          <>{mn ? "Нийт шилжүүлсэн" : "Total transferred"}: {num(`${transferredUnits} ш`)}</>)}
      </div>

      {/* ── KPI row 3: online buyers in the selected month ── */}
      <SectionLabel tone="cyan">
        {mn ? `Онлайн худалдан авагчид · ${selectedMonthLabel}` : `Online buyers · ${selectedMonthLabel}`}
      </SectionLabel>
      <div className="admin-kpi-grid crm-ov-kpi-row crm-ov-kpi-row-tight">
        {kpi(<UserCheck size={18} />, mn ? "Худалдан авалт хийсэн хэрэглэгч" : "Customers who bought",
          `${monthStats.buyers}`,
          monthStats.buyers > 0 ? "cyan" : undefined,
          <>
            {mn ? "Шинэ" : "New"}: {num(monthStats.newBuyers)} · {mn ? "Өмнө нь авч байсан" : "Returning"}:{" "}
            {num(monthStats.buyers - monthStats.newBuyers)}
          </>)}
        {kpi(<Repeat size={18} />, mn ? "2 ба түүнээс дээш удаа авсан" : "Bought 2+ times",
          `${monthStats.repeatBuyersInMonth}`,
          monthStats.repeatBuyersInMonth > 0 ? "cyan" : undefined,
          mn
            ? <>Энэ сард 2+ захиалга · Нийт хугацаанд 2+: {num(monthStats.repeatBuyersOverall)}</>
            : <>2+ orders this month · 2+ overall: {num(monthStats.repeatBuyersOverall)}</>)}
        {kpi(<Receipt size={18} />, mn ? "Нэг захиалгын дундаж үнэ" : "Average order value",
          formatStorePrice(monthStats.averageOrderValue),
          monthStats.averageOrderValue > 0 ? "cyan" : undefined,
          <>
            {mn ? "Медиан" : "Median"}: {num(formatStorePrice(monthStats.medianOrderValue))} · {num(monthStats.orders)}{" "}
            {mn ? "захиалга" : "orders"}
          </>)}
      </div>
      <p className="crm-ov-footnote">
        {mn
          ? "Зөвхөн төлөгдсөн онлайн захиалга (хүргэлтийн төлбөртэй). Хэрэглэгчийг нэвтэрсэн акаунтаар, нэвтрээгүй бол утасны дугаараар нь тоолно."
          : "Paid online orders only, delivery included. A customer is their signed-in account, or their phone number for a guest checkout."}
        {monthStats.unidentifiedOrders > 0 &&
          (mn
            ? ` ${monthStats.unidentifiedOrders} захиалгад акаунт, утас аль нь ч байхгүй тул хэрэглэгчид тоологдоогүй.`
            : ` ${monthStats.unidentifiedOrders} orders carry neither an account nor a phone and are not counted as customers.`)}
      </p>

      {/* ── KPI row 4: online channel ── */}
      <SectionLabel tone="blue">
        {mn ? "Онлайн суваг" : "Online channel"}
      </SectionLabel>
      <div className="admin-kpi-grid crm-ov-kpi-row">
        {kpi(<ShoppingBag size={18} />,
          mn ? `Онлайн захиалгын дүн · ${selectedMonthLabel}` : `Online orders · ${selectedMonthLabel}`,
          formatStorePrice(monthStats.revenue),
          monthStats.revenue > 0 ? "blue" : undefined,
          <>
            {num(monthStats.orders, "green", monthStats.orders)} {mn ? "төлөгдсөн" : "paid"} ·{" "}
            {num(monthStats.unpaidOrders, "amber", monthStats.unpaidOrders)} {mn ? "төлөгдөөгүй" : "unpaid"}
          </>)}
        {kpi(<ShoppingBag size={18} />, mn ? "Онлайн захиалга хүлээгдэж буй" : "Online orders pending",
          paidOrders.length + deliveringOrders.length,
          paidOrders.length + deliveringOrders.length > 0 ? "blue" : undefined,
          <>{mn ? "Өнөөдөр хүргэгдсэн" : "Delivered today"}: {num(deliveredToday.length, "green", deliveredToday.length)}</>)}
      </div>

      {/* ── Online channel detail: channel comparison + order status, selected month ── */}
      <div className="admin-two-col-grid crm-ov-grid">

        {/* Website vs Messenger */}
        <div className="admin-data-card">
          <CardHead
            icon={<ArrowLeftRight size={18} color={TONES.blue.ink} />}
            title={mn ? "Вэб сайт ба Messenger" : "Website vs Messenger"}
            sub={mn
              ? `${selectedMonthLabel} · ${monthCreatedOrders} захиалга`
              : `${selectedMonthLabel} · ${monthCreatedOrders} orders`}
          />
          <div className="crm-ov-card-body crm-ov-stack">
            {/* One bar, split by each channel's share of the month's orders */}
            <div className="crm-ov-split-bar" aria-hidden="true">
              {monthStats.bySource.map((entry) =>
                entry.created > 0 ? (
                  <div
                    key={entry.source}
                    style={{ width: `${(entry.created / monthCreatedOrders) * 100}%`, background: sourceTone(entry.source).fill }}
                  />
                ) : null,
              )}
            </div>
            {monthStats.bySource.map((entry) => {
              const tone = sourceTone(entry.source);
              return (
                <div key={entry.source} className="crm-ov-channel-row">
                  <div className="crm-ov-channel-head">
                    <span className="crm-ov-channel-name">
                      <span className="crm-ov-dot" style={{ background: tone.fill }} />
                      {orderSourceLabel(entry.source, language)}
                    </span>
                    <strong style={{ color: tone.ink }}>
                      {entry.created} {mn ? "захиалга" : "orders"} <small>({percentOf(entry.created, monthCreatedOrders)}%)</small>
                    </strong>
                  </div>
                  <div className="crm-ov-channel-stats">
                    <span>
                      {mn ? "Төлөгдсөн" : "Paid"}: <strong>{entry.paid}</strong>
                      {entry.created > 0 && ` (${percentOf(entry.paid, entry.created)}%)`}
                    </span>
                    <span>
                      {mn ? "Дүн" : "Revenue"}: <strong>{formatStorePrice(entry.revenue)}</strong>
                      {monthChannelRevenue > 0 && ` (${percentOf(entry.revenue, monthChannelRevenue)}%)`}
                    </span>
                    <span>
                      {mn ? "Дундаж" : "Average"}: <strong>{formatStorePrice(entry.paid > 0 ? Math.round(entry.revenue / entry.paid) : 0)}</strong>
                    </span>
                  </div>
                </div>
              );
            })}
            <p className="crm-ov-footnote crm-ov-footnote-inline">
              {mn
                ? "Төлөгдсөн %: тухайн сувгийн захиалгаас төлбөр нь төлөгдсөн хувь. Сайтын чатаар ирсэн захиалга Вэб сайтад тоологдоно."
                : "Paid %: share of the channel's orders that were paid. Orders from the site's chat count as Website."}
            </p>
          </div>
        </div>

        {/* Order status */}
        <div className="admin-data-card">
          <CardHead
            icon={<Package size={18} color={TONES.blue.ink} />}
            title={mn ? "Захиалгын төлөв" : "Order status"}
            sub={mn
              ? `${selectedMonthLabel}-д үүссэн ${monthCreatedOrders} захиалга · одоогийн төлөв`
              : `${monthCreatedOrders} orders placed in ${selectedMonthLabel} · where they stand now`}
            action={navLink("orders", mn ? "Захиалга руу" : "Orders")}
          />
          <div className="crm-ov-card-body crm-ov-stack">
            <div className="crm-ov-status-summary">
              <div>
                <span>{mn ? "Нийт захиалга" : "All orders"}</span>
                <strong>{monthCreatedOrders}</strong>
              </div>
              <div>
                <span>{mn ? "Төлбөр төлөгдсөн" : "Paid"}</span>
                <strong style={{ color: TONES.green.ink }}>
                  {monthStats.orders} <small>({percentOf(monthStats.orders, monthCreatedOrders)}%)</small>
                </strong>
              </div>
              <div>
                <span>{mn ? "Төлбөр хүлээгдэж буй" : "Awaiting payment"}</span>
                <strong style={{ color: TONES.gray.ink }}>
                  {monthStats.byStatus.new} <small>({percentOf(monthStats.byStatus.new, monthCreatedOrders)}%)</small>
                </strong>
              </div>
            </div>
            {orderStages.map((stage) => (
              <ShareRow
                key={stage.key}
                label={stage.label}
                count={monthStats.byStatus[stage.key]}
                pct={percentOf(monthStats.byStatus[stage.key], monthCreatedOrders)}
                tone={stage.tone}
              />
            ))}
          </div>
        </div>
      </div>

      {/* ── Row 1: Outstanding customers + Recent transactions ── */}
      <div className="admin-two-col-grid crm-ov-grid">

        {/* Outstanding balances */}
        <div className="admin-data-card">
          <CardHead
            icon={<Wallet size={18} color={customersWithDebt.length > 0 ? TONES.red.ink : TONES.gray.ink} />}
            title={mn ? "Авлагатай харилцагч" : "Outstanding balances"}
            sub={customersWithDebt.length > 0
              ? `${customersWithDebt.length} ${mn ? "харилцагч · нийт" : "customers · total"} ${formatStorePrice(totalOutstanding)}`
              : mn ? "Авлага байхгүй байна" : "No outstanding balances"}
            subTone={customersWithDebt.length > 0 ? "red" : undefined}
            action={navLink("crmCustomers", mn ? "Харилцагч руу" : "Customers")}
          />

          {customersWithDebt.length === 0 ? (
            <EmptyNote>{mn ? "Бүх харилцагчийн авлага тэглэгдсэн байна." : "All customer balances are settled."}</EmptyNote>
          ) : (
            <div className="admin-data-table-wrap">
              <table className="admin-data-table crm-ov-table">
                <thead>
                  <tr>
                    <th>{mn ? "Харилцагч" : "Customer"}</th>
                    <th className="crm-ov-num">{mn ? "Авлага" : "Outstanding"}</th>
                    <th className="crm-ov-num">{mn ? "Нийт борлуулалт" : "Total sales"}</th>
                    <th className="crm-ov-col-pct">{mn ? "Авлага %" : "Unpaid %"}</th>
                  </tr>
                </thead>
                <tbody>
                  {customersWithDebt.slice(0, 8).map((c: any) => (
                    <tr key={c.id}>
                      <td>
                        <div className="crm-ov-name-cell">
                          <strong>{c.name}</strong>
                          <span>{c.type === "organization" ? (mn ? "Байгууллага" : "Org") : (mn ? "Хувь хүн" : "Individual")}</span>
                        </div>
                      </td>
                      <td className="crm-ov-num crm-ov-strong" style={{ color: TONES.red.ink }}>
                        {formatStorePrice(c.outstandingBalance)}
                      </td>
                      <td className="crm-ov-num crm-ov-muted">
                        {formatStorePrice(c.totalSales)}
                      </td>
                      <td className="crm-ov-col-pct-cell">
                        <BalanceBar value={c.outstandingBalance} max={c.totalSales ?? 0} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Recent transactions */}
        <div className="admin-data-card">
          <CardHead
            icon={<ArrowLeftRight size={18} color={TONES.gray.ink} />}
            title={mn ? "Сүүлийн гүйлгээ" : "Recent transactions"}
            sub={mn ? `Нийт ${customerTransactions.length} гүйлгээ` : `${customerTransactions.length} total transactions`}
            action={navLink("crmCustomerTransactions", mn ? "Бүгдийг харах" : "View all")}
          />

          {recentTx.length === 0 ? (
            <EmptyNote>{mn ? "Гүйлгээ байхгүй байна." : "No transactions yet."}</EmptyNote>
          ) : (
            <div className="crm-ov-card-body crm-ov-stack-tight">
              {recentTx.map((tx: any) => {
                const transferred = tx.items.reduce((s: number, i: any) => s + (i.quantity ?? 0), 0);
                const sold        = tx.items.reduce((s: number, i: any) => s + (i.soldQuantity ?? 0), 0);
                const remaining   = transferred - sold;
                const tone = TONES[TX_TONE[tx.type] ?? "gray"];
                const paid = tx.payment?.status === "paid";
                return (
                  <div key={tx.id} className="crm-ov-tx-row" style={{ background: tone.soft, borderColor: tone.line }}>
                    <div className="crm-ov-tx-main">
                      <div className="crm-ov-tx-title">
                        {txTypeBadge(tx.type)}
                        <strong>{tx.customerSnapshot?.name || "—"}</strong>
                      </div>
                      <span className="crm-ov-tx-meta">
                        {formatAdminDateTime(tx.transactionDate ?? tx.createdAt, language)}
                        {remaining > 0 && (
                          <span style={{ color: TONES.amber.ink, fontWeight: 600 }}>
                            {" · "}{remaining} ш {mn ? "үлдэгдэл" : "remaining"}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="crm-ov-tx-side">
                      <div className="crm-ov-tx-amount" style={{ color: tx.type === "return" ? TONES.red.ink : undefined }}>
                        {formatStorePrice(tx.totals?.grandTotal)}
                      </div>
                      <div className="crm-ov-tx-status" style={{ color: paid ? TONES.green.ink : TONES.amber.ink }}>
                        {paid ? (mn ? "Төлөгдсөн" : "Paid") : (mn ? "Хүлээгдэж буй" : "Pending")}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ── Row 2: Top customers + Segments & Online orders ── */}
      <div className="admin-two-col-grid">

        {/* Top customers */}
        <div className="admin-data-card">
          <CardHead
            icon={<TrendingUp size={18} color={TONES.green.ink} />}
            title={mn ? "Шилдэг харилцагч" : "Top customers"}
            sub={mn ? "Нийт борлуулалтаар эрэмбэлсэн" : "Ranked by total sales"}
            action={navLink("crmCustomers", mn ? "Бүгдийг харах" : "View all")}
          />

          {topCustomers.length === 0 ? (
            <EmptyNote>{mn ? "Борлуулалтын мэдээлэл байхгүй байна." : "No sales data available."}</EmptyNote>
          ) : (
            <div className="admin-data-table-wrap">
              <table className="admin-data-table crm-ov-table">
                <thead>
                  <tr>
                    <th className="crm-ov-col-rank">#</th>
                    <th>{mn ? "Харилцагч" : "Customer"}</th>
                    <th className="crm-ov-num">{copy.customerTotalSales}</th>
                    <th className="crm-ov-num">{mn ? "Авлага" : "Balance"}</th>
                  </tr>
                </thead>
                <tbody>
                  {topCustomers.map((c: any, i: number) => (
                    <tr key={c.id}>
                      <td className="crm-ov-rank" style={{ color: i < 3 ? TONES.amber.ink : TONES.gray.ink }}>
                        {i + 1}
                      </td>
                      <td>
                        <div className="crm-ov-name-cell">
                          <strong>{c.name}</strong>
                          <span>{c.type === "organization" ? (mn ? "Байгууллага" : "Org") : (mn ? "Хувь хүн" : "Individual")}</span>
                        </div>
                      </td>
                      <td className="crm-ov-num crm-ov-strong" style={{ color: TONES.green.ink }}>
                        {formatStorePrice(c.totalSales)}
                      </td>
                      <td
                        className="crm-ov-num"
                        style={{ color: (c.outstandingBalance ?? 0) > 0 ? TONES.red.ink : TONES.gray.ink }}
                      >
                        {(c.outstandingBalance ?? 0) > 0 ? formatStorePrice(c.outstandingBalance) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right column: Segments + Online orders */}
        <div className="crm-ov-column">

          {/* Customer segments */}
          <div className="admin-data-card">
            <CardHead
              icon={<Users size={18} color={TONES.gray.ink} />}
              title={mn ? "Харилцагчийн бүтэц" : "Customer segments"}
              sub={mn ? `Нийт ${customers.length} харилцагч` : `${customers.length} total customers`}
              action={navLink("crmCustomers", mn ? "Харилцагч" : "Customers")}
            />
            <div className="crm-ov-card-body crm-ov-stack">
              {segments.map((seg) => (
                <ShareRow
                  key={seg.label}
                  label={seg.label}
                  count={seg.count}
                  pct={percentOf(seg.count, customers.length)}
                  tone={seg.tone}
                />
              ))}
              <div className="crm-ov-mini-grid">
                {[
                  { label: mn ? "Идэвхтэй" : "Active",   count: activeCustomers.length,                    tone: "green" as Tone },
                  { label: mn ? "Идэвхгүй" : "Inactive", count: customers.length - activeCustomers.length, tone: "gray" as Tone },
                ].map((seg) => (
                  <div key={seg.label} className="crm-ov-mini">
                    <span>{seg.label}</span>
                    <strong style={{ color: TONES[seg.tone].ink }}>{seg.count}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Online order pipeline */}
          <div className="admin-data-card">
            <CardHead
              icon={<ShoppingBag size={18} color={TONES.blue.ink} />}
              title={mn ? "Онлайн захиалга" : "Online orders"}
              sub={mn ? `Өнөөдөр ${deliveredToday.length} захиалга хүргэгдсэн` : `${deliveredToday.length} delivered today`}
              action={navLink("orders", mn ? "Захиалга руу" : "Go to orders")}
            />
            <div className="crm-ov-card-body crm-ov-stack">
              {[
                { list: paidOrders,       tone: "amber" as Tone, label: mn ? "Хүргэлт хүлээж буй" : "Awaiting dispatch" },
                { list: deliveringOrders, tone: "blue" as Tone,  label: mn ? "Хүргэлтэнд гарсан" : "In transit" },
              ].map(({ list, tone, label }) =>
                list.length > 0 ? (
                  <div key={label}>
                    <SectionLabel tone={tone}>
                      {label} · {list.length}
                    </SectionLabel>
                    <div className="crm-ov-stack-tight">
                      {list.slice(0, 3).map((o: any) => (
                        <div
                          key={o.id}
                          className="crm-ov-order-row"
                          style={{ background: TONES[tone].soft, borderColor: TONES[tone].line }}
                        >
                          <strong className="crm-ov-order-id">#{o.orderNumber}</strong>
                          <span className="crm-ov-order-name">
                            {o.customer?.fullName || o.customer?.phoneNumber || "—"}
                          </span>
                          <span className="crm-ov-order-amount">{formatStorePrice(o.totals?.grandTotal)}</span>
                          {orderStatusBadge(o.status)}
                        </div>
                      ))}
                      {list.length > 3 && (
                        <p className="crm-ov-more">+{list.length - 3} {mn ? "захиалга" : "more"}</p>
                      )}
                    </div>
                  </div>
                ) : null,
              )}
              {paidOrders.length === 0 && deliveringOrders.length === 0 && (
                <p className="crm-ov-empty crm-ov-empty-inline">
                  {mn ? "Хүлээгдэж буй захиалга байхгүй байна." : "No pending online orders."}
                </p>
              )}
            </div>
          </div>

        </div>
      </div>
    </>
  );
}
