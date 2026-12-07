import { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Package, Phone, StickyNote } from "lucide-react";
import type { Product } from "../../data/products";
import { subscribeToChatMessages } from "../../lib/chat/conversationStore";
import type { ChatLeadRecord, ChatMessageRecord } from "../../lib/chat/types";
import { AdminModal } from "./AdminModal";
import { LeadItemList } from "./LeadItemList";
import "../../components/chat/ChatPanel.css";
import "./ChatAdmin.css";

const COPY = {
  MN: {
    title: "Чатын дэлгэрэнгүй",
    loading: "Ачаалж байна…",
    noConversation: "Энэ хүсэлтэд холбогдсон чат алга.",
    noMessages: "Энэ ярианд мессеж алга.",
    loadError: "Чатыг уншиж чадсангүй.",
    customer: "Харилцагч",
    bot: "Бот",
    admin: "Ажилтан",
    phone: "Утас",
    address: "Хаяг",
    items: "Бараа",
    note: "Тайлбар",
    missing: "—",
    today: "Өнөөдөр",
    yesterday: "Өчигдөр",
  },
  EN: {
    title: "Chat details",
    loading: "Loading…",
    noConversation: "This request has no linked chat.",
    noMessages: "No messages in this conversation.",
    loadError: "Could not load the chat.",
    customer: "Customer",
    bot: "Bot",
    admin: "Staff",
    phone: "Phone",
    address: "Address",
    items: "Items",
    note: "Note",
    missing: "—",
    today: "Today",
    yesterday: "Yesterday",
  },
} as const;

type Language = "MN" | "EN";

function localeFor(language: Language): string {
  return language === "MN" ? "mn-MN" : "en-GB";
}

function parseDate(iso: string | null): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(date: Date, copy: (typeof COPY)[Language], language: Language): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(date) === dayKey(today)) return copy.today;
  if (dayKey(date) === dayKey(yesterday)) return copy.yesterday;
  return date.toLocaleDateString(localeFor(language), {
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * The conversation behind a chat request, read-only. Opened from the Чатын хүсэлт list
 * so an admin can check what the customer actually wrote — the size, the address, a
 * change of mind — before turning the request into a sale.
 */
export function LeadConversationModal({
  lead,
  chatName,
  products,
  language,
  onClose,
}: {
  lead: ChatLeadRecord;
  chatName: string;
  products: Product[];
  language: Language;
  onClose: () => void;
}) {
  const copy = COPY[language];
  const conversationId = lead.conversationId;
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    return subscribeToChatMessages(conversationId, {
      onData: (next) => {
        setMessages(next);
        setLoaded(true);
        setError("");
      },
      onError: () => {
        setError(copy.loadError);
        setLoaded(true);
      },
    });
  }, [conversationId, copy.loadError]);

  // Newest at the bottom, where the order was placed.
  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = useMemo(() => {
    const result: { key: string; label: string; items: ChatMessageRecord[] }[] = [];
    for (const message of messages) {
      const date = parseDate(message.createdAt);
      const key = date ? dayKey(date) : "unknown";
      const last = result[result.length - 1];
      if (last && last.key === key) {
        last.items.push(message);
      } else {
        result.push({ key, label: date ? dayLabel(date, copy, language) : "", items: [message] });
      }
    }
    return result;
  }, [messages, copy, language]);

  const title = chatName || lead.customerName.trim() || copy.title;
  const orderName = lead.customerName.trim();

  return (
    <AdminModal
      title={title}
      description={orderName && orderName !== title ? orderName : copy.title}
      onClose={onClose}
      wide
    >
      <dl className="chat-lead-detail">
        <div>
          <dt>
            <Phone size={13} /> {copy.phone}
          </dt>
          <dd>{lead.customerPhone || copy.missing}</dd>
        </div>
        <div>
          <dt>
            <MapPin size={13} /> {copy.address}
          </dt>
          <dd>{lead.address || copy.missing}</dd>
        </div>
        {lead.note && (
          <div>
            <dt>
              <StickyNote size={13} /> {copy.note}
            </dt>
            <dd>{lead.note}</dd>
          </div>
        )}
      </dl>

      <div className="chat-lead-detail-items">
        <span className="chat-lead-detail-label">
          <Package size={13} /> {copy.items}
        </span>
        {lead.items.length === 0 ? (
          <p>{copy.missing}</p>
        ) : (
          <LeadItemList items={lead.items} products={products} size="md" />
        )}
      </div>

      <div className="chat-panel-scroll chat-lead-messages" ref={scrollRef}>
        {!conversationId ? (
          <p className="chat-inbox-empty">{copy.noConversation}</p>
        ) : error ? (
          <p className="chat-inbox-empty">{error}</p>
        ) : !loaded ? (
          <p className="chat-inbox-empty">{copy.loading}</p>
        ) : messages.length === 0 ? (
          <p className="chat-inbox-empty">{copy.noMessages}</p>
        ) : (
          groups.map((group) => (
            <div key={group.key} className="chat-day-group">
              {group.label && (
                <div className="chat-day-divider">
                  <span>{group.label}</span>
                </div>
              )}
              {group.items.map((message) => (
                <div key={message.id} className={`chat-bubble-row chat-bubble-row-${message.role}`}>
                  <div className={`chat-bubble chat-bubble-${message.role}`}>
                    <span className="chat-bubble-author">
                      {message.role === "user"
                        ? copy.customer
                        : message.role === "admin"
                          ? message.authorName || copy.admin
                          : copy.bot}
                    </span>
                    <p>{message.content}</p>
                    <small className="chat-bubble-meta">
                      {parseDate(message.createdAt)?.toLocaleTimeString(localeFor(language), {
                        hour: "2-digit",
                        minute: "2-digit",
                      }) ?? ""}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </AdminModal>
  );
}
