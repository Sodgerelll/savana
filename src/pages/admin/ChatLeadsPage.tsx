import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  Facebook,
  Globe,
  Instagram,
  ShoppingBag,
} from "lucide-react";
import { fetchConversationNames } from "../../lib/chat/conversationStore";
import { downloadCsv } from "../../lib/chat/exportCsv";
import { convertLeadToSale, LeadConversionError } from "../../lib/chat/leadStore";
import type { ChatChannel, ChatConversationRecord, ChatLeadRecord } from "../../lib/chat/types";
import type { Product } from "../../data/products";
import type { AdminCtx } from "./adminShellTypes";
import { LeadConversationModal } from "./LeadConversationModal";
import { LeadItemList } from "./LeadItemList";
import "./ChatAdmin.css";

const COPY = {
  MN: {
    kicker: "AI Chat",
    title: "Чатын хүсэлт",
    text: "Чатаас ирсэн захиалга, лавлагаа. Хянаад борлуулалт болгож хувиргана.",
    newOnly: "Зөвхөн шинэ",
    all: "Бүгд",
    empty: "Одоогоор хүсэлт алга.",
    customer: "Харилцагч",
    chatName: "Чатын нэр",
    orderName: "Захиалгын нэр",
    items: "Бараа",
    channel: "Суваг",
    status: "Төлөв",
    received: "Ирсэн",
    phone: "Утас",
    address: "Хаяг",
    note: "Тайлбар",
    actions: "Үйлдэл",
    convert: "Борлуулалт болгох",
    converting: "Үүсгэж байна…",
    missingContact: "Нэр/утас дутуу",
    missingAddress: "Хаяг дутуу",
    openChat: "Чатын дэлгэрэнгүйг харах",
    exportCsv: "Excel татах",
    converted: (n: string) => `${n} дугаартай борлуулалт үүслээ. Төлбөрийг Борлуулалт хэсгээс баталгаажуулна уу.`,
    cannotConvert: (missing: string) =>
      `Борлуулалт болгох боломжгүй: ${missing} дутуу байна. Мөр дээр дарж чатаас шалгана уу.`,
    missingParts: { name: "нэр", phone: "утасны дугаар", items: "бараа" },
    total: "Нийт хүсэлт",
    pending: "Хүлээгдэж буй",
    convertedCount: "Борлуулалт болсон",
    statusLabels: {
      new: "Шинэ",
      processing: "Боловсруулж буй",
      converted: "Борлуулалт болсон",
      dismissed: "Хаагдсан",
    },
    typeLabels: {
      order: "Захиалга",
      inquiry: "Лавлагаа",
      complaint: "Гомдол",
      callback: "Эргэж залгах",
    },
  },
  EN: {
    kicker: "AI Chat",
    title: "Chat requests",
    text: "Orders and enquiries captured in chat. Review, then convert to a sale.",
    newOnly: "New only",
    all: "All",
    empty: "No requests yet.",
    customer: "Customer",
    chatName: "Chat name",
    orderName: "Order name",
    items: "Items",
    channel: "Channel",
    status: "Status",
    received: "Received",
    phone: "Phone",
    address: "Address",
    note: "Note",
    actions: "Actions",
    convert: "Convert to sale",
    converting: "Creating…",
    missingContact: "Name/phone missing",
    missingAddress: "Address missing",
    openChat: "View chat details",
    exportCsv: "Export",
    converted: (n: string) => `Sale ${n} created. Confirm its payment under Sales.`,
    cannotConvert: (missing: string) =>
      `Cannot convert: ${missing} missing. Click the row to check the chat.`,
    missingParts: { name: "name", phone: "phone number", items: "items" },
    total: "Requests",
    pending: "Pending",
    convertedCount: "Converted",
    statusLabels: {
      new: "New",
      processing: "In progress",
      converted: "Converted",
      dismissed: "Dismissed",
    },
    typeLabels: {
      order: "Order",
      inquiry: "Enquiry",
      complaint: "Complaint",
      callback: "Callback",
    },
  },
} as const;

const CHANNEL_ICONS: Record<ChatChannel, React.ReactNode> = {
  facebook: <Facebook size={13} />,
  instagram: <Instagram size={13} />,
  widget: <Globe size={13} />,
  admin_test: <Globe size={13} />,
};

/** `YYYY-MM-DD HH:mm`, local time — the same in both languages and sortable as text. */
function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

export default function ChatLeadsPage({ ctx }: { ctx: AdminCtx }) {
  const { language, chatLeads, chatLeadsError, chatConversations, products, discounts, user, profile, settings } = ctx;
  const copy = COPY[(language as "MN" | "EN") ?? "MN"] ?? COPY.MN;
  const leads = useMemo(() => (chatLeads ?? []) as ChatLeadRecord[], [chatLeads]);
  const catalog = useMemo(() => (products ?? []) as Product[], [products]);

  // The Messenger / Instagram name lives on the thread, not the lead: a lead
  // only has the name the customer typed into the order, often nothing at all.
  // The live list covers recent threads; older ones are read one by one.
  const liveNames = useMemo(() => {
    const names: Record<string, string> = {};
    for (const conversation of (chatConversations ?? []) as ChatConversationRecord[]) {
      const name = conversation.customerName?.trim();
      if (name) names[conversation.id] = name;
    }
    return names;
  }, [chatConversations]);
  const [fetchedNames, setFetchedNames] = useState<Record<string, string>>({});
  const [triedIds] = useState(() => new Set<string>());

  useEffect(() => {
    const missing = leads
      .map((lead) => lead.conversationId)
      .filter((id) => id && !liveNames[id] && !triedIds.has(id));
    if (missing.length === 0) return;
    // Remembered before the read, so a thread with no name is asked for once.
    missing.forEach((id) => triedIds.add(id));

    let cancelled = false;
    void fetchConversationNames(missing).then((names) => {
      if (!cancelled && Object.keys(names).length > 0) {
        setFetchedNames((current) => ({ ...current, ...names }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [leads, liveNames, triedIds]);

  const chatNameFor = (lead: ChatLeadRecord): string =>
    liveNames[lead.conversationId] ?? fetchedNames[lead.conversationId] ?? "";

  /** The lead as a sale should see it: the chat name stands in for a name never typed. */
  const withChatName = (lead: ChatLeadRecord): ChatLeadRecord =>
    lead.customerName.trim() ? lead : { ...lead, customerName: chatNameFor(lead) };

  const [newOnly, setNewOnly] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** What the last click on a row's button came to, shown on that row. */
  const [feedback, setFeedback] = useState<Record<string, { tone: "ok" | "error"; text: string }>>({});
  /**
   * Leads converted on this screen. They stay listed under "new only" until the page is
   * left, so the row and its confirmation do not vanish the instant the button works.
   */
  const [justConverted, setJustConverted] = useState<ReadonlySet<string>>(() => new Set());
  const [openLeadId, setOpenLeadId] = useState<string | null>(null);
  const openLead = openLeadId ? leads.find((lead) => lead.id === openLeadId) ?? null : null;

  const visible = useMemo(
    () => (newOnly ? leads.filter((lead) => lead.status === "new" || justConverted.has(lead.id)) : leads),
    [leads, newOnly, justConverted],
  );

  const counts = useMemo(
    () => ({
      total: leads.length,
      pending: leads.filter((lead) => lead.status === "new").length,
      converted: leads.filter((lead) => lead.status === "converted").length,
    }),
    [leads],
  );

  /** Exports what is on screen, filters included — what you see is what you get. */
  function exportVisible() {
    downloadCsv(
      "chat-leads",
      [
        copy.received,
        copy.chatName,
        copy.orderName,
        copy.phone,
        copy.address,
        copy.items,
        copy.channel,
        copy.status,
        copy.note,
      ],
      visible.map((lead) => [
        formatDate(lead.createdAt),
        chatNameFor(lead),
        lead.customerName,
        lead.customerPhone,
        lead.address,
        lead.items.map((item) => `${item.name} × ${item.quantity}`).join("; "),
        lead.channel,
        copy.statusLabels[lead.status],
        lead.note,
      ]),
    );
  }

  /** What still stops a lead from becoming a sale, in words; empty when nothing does. */
  function missingFor(lead: ChatLeadRecord): string {
    const parts: string[] = [];
    if (!withChatName(lead).customerName.trim()) parts.push(copy.missingParts.name);
    if (!lead.customerPhone.trim()) parts.push(copy.missingParts.phone);
    if (lead.items.length === 0) parts.push(copy.missingParts.items);
    return parts.join(", ");
  }

  async function convert(lead: ChatLeadRecord) {
    const missing = missingFor(lead);
    if (missing) {
      setFeedback((current) => ({ ...current, [lead.id]: { tone: "error", text: copy.cannotConvert(missing) } }));
      return;
    }

    setBusyId(lead.id);
    setFeedback((current) => {
      const next = { ...current };
      delete next[lead.id];
      return next;
    });
    try {
      const result = await convertLeadToSale(
        withChatName(lead),
        catalog,
        {
          uid: user?.uid ?? "",
          name: profile?.displayName ?? profile?.email ?? "Админ",
        },
        {
          shippingFee: settings.shippingFee,
          freeShippingThreshold: settings.freeShippingThreshold,
          vatMode: settings.vatMode,
          discounts: discounts ?? [],
        },
      );
      setJustConverted((current) => new Set(current).add(lead.id));
      setFeedback((current) => ({ ...current, [lead.id]: { tone: "ok", text: copy.converted(result.saleNumber) } }));
    } catch (caught) {
      const text =
        caught instanceof LeadConversionError || caught instanceof Error ? caught.message : String(caught);
      setFeedback((current) => ({ ...current, [lead.id]: { tone: "error", text } }));
    } finally {
      setBusyId(null);
    }
  }


  return (
    <>
      <div className="admin-topbar">
        <div>
          <p className="admin-kicker">{copy.kicker}</p>
          <h1>{copy.title}</h1>
          <p>{copy.text}</p>
        </div>
        <div className="admin-topbar-actions">
          <button type="button" className="btn" onClick={exportVisible} disabled={visible.length === 0}>
            <Download size={15} />
            {copy.exportCsv}
          </button>
          <button
            type="button"
            className={`btn ${newOnly ? "btn-primary" : ""}`}
            onClick={() => setNewOnly((value) => !value)}
          >
            {newOnly ? copy.all : copy.newOnly}
          </button>
        </div>
      </div>

      {chatLeadsError && <div className="admin-sync-error">{chatLeadsError}</div>}

      <div className="admin-summary-grid">
        <div className="admin-summary-card admin-summary-card-compact">
          <span>{copy.total}</span>
          <strong>{counts.total}</strong>
        </div>
        <div className="admin-summary-card admin-summary-card-compact">
          <span>{copy.pending}</span>
          <strong>{counts.pending}</strong>
        </div>
        <div className="admin-summary-card admin-summary-card-compact">
          <span>{copy.convertedCount}</span>
          <strong>{counts.converted}</strong>
        </div>
      </div>

      <div className="admin-data-card">
        <div className="admin-data-card-head">
          <div>
            <h2>{copy.title}</h2>
            <p>{copy.text}</p>
          </div>
        </div>
        <div className="admin-data-table-wrap">
          <table className="admin-data-table">
            <thead>
              <tr>
                <th>{copy.received}</th>
                <th>{copy.customer}</th>
                <th>{copy.items}</th>
                <th>{copy.channel}</th>
                <th>{copy.status}</th>
                <th>{copy.actions}</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="admin-table-empty">
                    {copy.empty}
                  </td>
                </tr>
              ) : (
                visible.map((lead) => {
                  const chatName = chatNameFor(lead);
                  const orderName = lead.customerName.trim();
                  const busy = busyId === lead.id;

                  return (
                    <tr
                      key={lead.id}
                      className="chat-lead-row"
                      tabIndex={0}
                      title={copy.openChat}
                      onClick={(event) => {
                        // The action buttons have their own jobs.
                        if ((event.target as HTMLElement).closest("button, a, input")) return;
                        setOpenLeadId(lead.id);
                      }}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setOpenLeadId(lead.id);
                        }
                      }}
                    >
                      <td>
                        <div className="admin-table-primary">
                          <strong>{formatDate(lead.createdAt)}</strong>
                          <small>{copy.typeLabels[lead.type]}</small>
                        </div>
                      </td>
                      <td>
                        <div className="admin-table-primary">
                          <strong className="chat-lead-name">
                            {chatName && CHANNEL_ICONS[lead.channel]}
                            {chatName || orderName || "—"}
                          </strong>
                          {/* The name typed into the order, when it says something
                              the chat name does not — often a relative's. */}
                          {chatName && orderName && orderName !== chatName && (
                            <small>
                              {copy.orderName}: {orderName}
                            </small>
                          )}
                          <small>
                            {lead.customerPhone || (
                              <span style={{ color: "var(--color-sale, #d72c0d)" }}>
                                {copy.missingContact}
                              </span>
                            )}
                          </small>
                          {/* Shown here because a lead with no address becomes a
                              sale nobody can deliver, and that was invisible
                              until the driver rang in. */}
                          <small>
                            {lead.address || (
                              <span style={{ color: "var(--color-sale, #d72c0d)" }}>
                                {copy.missingAddress}
                              </span>
                            )}
                          </small>
                        </div>
                      </td>
                      <td>
                        <div className="admin-table-primary admin-table-cell-wrap">
                          {lead.items.length === 0 ? (
                            "—"
                          ) : (
                            <LeadItemList items={lead.items} products={catalog} />
                          )}
                          {lead.note && <small>{lead.note}</small>}
                        </div>
                      </td>
                      <td>
                        <span className="chat-thread-channel">
                          {CHANNEL_ICONS[lead.channel]}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`chat-thread-status ${
                            lead.status === "converted" ? "chat-thread-status-human" : ""
                          }`}
                        >
                          {copy.statusLabels[lead.status]}
                        </span>
                      </td>
                      <td>
                        <div className="admin-table-actions">
                          {lead.status === "new" && (
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() => void convert(lead)}
                              disabled={busy}
                              aria-busy={busy}
                            >
                              <ShoppingBag size={15} />
                              {busy ? copy.converting : copy.convert}
                            </button>
                          )}
                          {lead.status === "converted" && (
                            <span className="chat-lead-done">
                              <CheckCircle2 size={15} />
                            </span>
                          )}
                        </div>
                        {feedback[lead.id] && (
                          <small
                            className={`chat-lead-feedback chat-lead-feedback-${feedback[lead.id].tone}`}
                            role={feedback[lead.id].tone === "error" ? "alert" : "status"}
                          >
                            {feedback[lead.id].text}
                          </small>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {openLead && (
        <LeadConversationModal
          key={openLead.id}
          lead={openLead}
          chatName={chatNameFor(openLead)}
          products={catalog}
          language={(language as "MN" | "EN") === "EN" ? "EN" : "MN"}
          onClose={() => setOpenLeadId(null)}
        />
      )}
    </>
  );
}
