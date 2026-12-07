import { logError } from '../../_lib/errorLog.js';
import { CONVERSATIONS_COLLECTION, readRecentMessages } from './conversation.js';
// Capturing chat requests as leads, and the phone/name parsing that fills them.
//
// A lead is deliberately NOT an order: the bot never creates one in `orders`.
// An admin reviews the lead and converts it, so a misparsed chat cannot put a
// bogus row into the ledger.

/* eslint-disable @typescript-eslint/no-explicit-any */

export const LEADS_COLLECTION = 'chat_leads';

export type ChatLeadType = 'order' | 'inquiry' | 'complaint' | 'callback';

export interface ChatLeadItemInput {
  productId: number | null;
  name: string;
  variant: string | null;
  quantity: number;
}

export interface CreateChatLeadInput {
  type: ChatLeadType;
  conversationId: string;
  channel: string;
  customerName: string;
  customerPhone: string;
  /** Where it goes. Free text as the customer typed it — a chat cannot ask for five fields. */
  address: string;
  note: string;
  items: ChatLeadItemInput[];
}

/**
 * A Mongolian mobile number: exactly 8 digits starting 6, 7, 8 or 9.
 *
 * Customers type these with spaces, dashes or a +976 prefix, and often inside a
 * sentence that also holds a quantity or a date — so we strip separators, drop
 * a leading country code, then look for an 8-digit run that is not glued to
 * more digits on either side.
 */
export function extractPhone(text: string): string | null {
  if (!text) {
    return null;
  }

  // Collapse the separators people put inside a number, but keep other
  // characters so neighbouring numbers stay separate tokens.
  const normalized = String(text).replace(/[\s\-()]/g, '');

  // Longest-first so +976 is consumed before the bare 8-digit match runs.
  const withCountryCode = /(?:\+?976)(\d{8})(?!\d)/.exec(normalized);
  if (withCountryCode && /^[6789]/.test(withCountryCode[1])) {
    return withCountryCode[1];
  }

  const matches = normalized.match(/(?<!\d)[6789]\d{7}(?!\d)/g);
  return matches && matches.length > 0 ? matches[0] : null;
}

/**
 * Every Mongolian mobile number in a message, normalised to its eight digits —
 * not just the first, so "99119911, эсвэл 88118811" yields both.
 */
export function extractPhones(text: string): string[] {
  if (!text) {
    return [];
  }

  const normalized = String(text).replace(/[\s\-()]/g, '');
  const found = new Set<string>();

  for (const match of normalized.matchAll(/(?:\+?976)([6789]\d{7})(?!\d)/g)) {
    found.add(match[1]);
  }
  for (const match of normalized.matchAll(/(?<!\d)([6789]\d{7})(?!\d)/g)) {
    found.add(match[1]);
  }

  return [...found];
}

/** How far back the customer's own messages are searched for a phone number. */
const PHONE_LOOKBACK_MESSAGES = 60;

/**
 * The phone numbers this customer has actually given: written in their own
 * messages, already captured on the thread's open order lead, or on the thread
 * itself (where a signed-in shopper's account number is put).
 *
 * confirm_order checks the number the model hands it against this list. The
 * model fills that argument itself, and a model can carry a number over from
 * an example, from another product's page or from nowhere at all — an order
 * whose phone the customer never gave is one nobody can reach.
 */
export async function knownCustomerPhones(db: any, conversationId: string): Promise<string[]> {
  const [messages, lead, conversation] = await Promise.all([
    readRecentMessages(db, conversationId, PHONE_LOOKBACK_MESSAGES).catch(() => []),
    findOpenLead(db, conversationId),
    db
      .collection(CONVERSATIONS_COLLECTION)
      .doc(conversationId)
      .get()
      .catch(() => null),
  ]);

  const phones = new Set<string>();
  for (const message of messages) {
    if (message.role === 'user') {
      extractPhones(message.content).forEach((phone) => phones.add(phone));
    }
  }
  extractPhones(String(lead?.data.customerPhone ?? '')).forEach((phone) => phones.add(phone));
  const threadPhone = conversation?.exists ? conversation.data()?.customerPhone : null;
  extractPhones(String(threadPhone ?? '')).forEach((phone) => phones.add(phone));

  return [...phones];
}

/**
 * Best-effort name extraction from a line like "Нэр: Бат" or "Батаа 99119911".
 * Returns null rather than guessing — an admin filling in a blank is better
 * than an order addressed to the wrong person.
 */
export function extractName(text: string): string | null {
  if (!text) {
    return null;
  }

  const labelled = /(?:нэр|name)\s*[:：]\s*([^\n,;]{2,60})/i.exec(text);
  if (labelled) {
    const value = labelled[1].trim();
    if (value) {
      return value;
    }
  }

  // "Бат 99119911" — a short Cyrillic run immediately before a phone number.
  const beforePhone = /([Ѐ-ӿ][Ѐ-ӿ\s.]{1,40}?)\s*(?:\+?976)?[6789]\d{7}/.exec(
    String(text).replace(/[-()]/g, ''),
  );
  if (beforePhone) {
    const value = beforePhone[1].trim().replace(/\s+/g, ' ');
    // Reject conversational lead-ins that happen to sit before the number.
    if (value.length >= 2 && !/(утас|дугаар|байна|болно|за|тийм)$/i.test(value)) {
      return value;
    }
  }

  return null;
}

/** Everything needed to raise a lead is present. */
export function isLeadComplete(lead: { customerName: string; customerPhone: string }): boolean {
  return lead.customerName.trim().length > 0 && lead.customerPhone.trim().length > 0;
}

/**
 * Writes the lead. Server-side only — the Firestore rules deny client creates
 * precisely so a forged lead cannot appear as if it came from a real chat.
 */
export async function createChatLead(db: any, input: CreateChatLeadInput): Promise<string> {
  const now = new Date();
  const ref = db.collection(LEADS_COLLECTION).doc();

  await ref.set({
    schemaVersion: 1,
    type: input.type,
    status: 'new',
    conversationId: input.conversationId,
    channel: input.channel,
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    address: input.address.trim(),
    note: input.note.trim(),
    items: input.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      variant: item.variant,
      quantity: item.quantity,
    })),
    convertedOrderId: null,
    createdAt: now,
    updatedAt: now,
  });

  return ref.id;
}

/**
 * Finds the open order lead on a conversation, so a customer who sends their
 * name and phone across several messages tops up one lead rather than creating
 * a new one per message.
 */
export async function findOpenLead(db: any, conversationId: string): Promise<
  { id: string; data: Record<string, unknown> } | null
> {
  try {
    const snapshot = await db
      .collection(LEADS_COLLECTION)
      .where('conversationId', '==', conversationId)
      .where('status', '==', 'new')
      .limit(1)
      .get();

    if (snapshot.empty) {
      return null;
    }

    return { id: snapshot.docs[0].id, data: snapshot.docs[0].data() };
  } catch (err) {
    await logError({ source: 'chat', action: 'chat/leads', message: 'open lead lookup failed', error: err });
    return null;
  }
}

export async function updateChatLead(
  db: any,
  leadId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await db
    .collection(LEADS_COLLECTION)
    .doc(leadId)
    .set({ ...patch, updatedAt: new Date() }, { merge: true });
}

// ─── The basket before there is a lead ──────────────────────────────────────
//
// A chat request (lead) is raised only once the customer has given a phone
// number: a request nobody can ring back is not one an admin can act on. Until
// then, what the customer has picked out waits on the conversation itself.

/** Conversation field holding the basket while no phone has been given. */
export const PENDING_BASKET_FIELD = 'pendingBasket';
/** When that basket last changed — what the follow-up nudge times itself from. */
export const PENDING_BASKET_AT_FIELD = 'pendingBasketAt';
/** Set once the waiting basket has been nudged about, so it is nudged once. */
export const PENDING_BASKET_FOLLOW_UP_FIELD = 'pendingBasketFollowUpSentAt';

function normaliseItems(value: unknown): ChatLeadItemInput[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item: any) => ({
      productId: typeof item?.productId === 'number' ? item.productId : null,
      name: String(item?.name ?? ''),
      variant: typeof item?.variant === 'string' ? item.variant : null,
      quantity: Math.max(1, Math.floor(Number(item?.quantity) || 1)),
    }))
    .filter((item) => item.name.trim().length > 0 || item.productId !== null);
}

async function readPendingBasket(db: any, conversationId: string): Promise<ChatLeadItemInput[]> {
  const snapshot = await db.collection(CONVERSATIONS_COLLECTION).doc(conversationId).get();
  return snapshot?.exists ? normaliseItems(snapshot.data()?.[PENDING_BASKET_FIELD]) : [];
}

async function writePendingBasket(
  db: any,
  conversationId: string,
  items: ChatLeadItemInput[] | null,
): Promise<void> {
  const patch: Record<string, unknown> =
    items && items.length > 0
      ? { [PENDING_BASKET_FIELD]: items, [PENDING_BASKET_AT_FIELD]: new Date() }
      : // Emptied: the next basket on this thread starts over, nudge included.
        {
          [PENDING_BASKET_FIELD]: null,
          [PENDING_BASKET_AT_FIELD]: null,
          [PENDING_BASKET_FOLLOW_UP_FIELD]: null,
        };
  await db.collection(CONVERSATIONS_COLLECTION).doc(conversationId).set(patch, { merge: true });
}

/** Empties the waiting basket once a lead (or an order) has taken it over. */
export async function clearPendingBasket(db: any, conversationId: string): Promise<void> {
  await writePendingBasket(db, conversationId, null);
}

/** What the customer has put aside: the open lead's lines, or the basket still waiting for a phone. */
export async function readBasket(db: any, conversationId: string): Promise<ChatLeadItemInput[]> {
  const open = await findOpenLead(db, conversationId);
  if (open) {
    return normaliseItems(open.data.items);
  }
  return readPendingBasket(db, conversationId);
}

/** The phone a new lead opens with: the newest one the customer wrote, else the thread's. */
async function phoneForNewLead(db: any, conversationId: string): Promise<string | null> {
  const messages = await readRecentMessages(db, conversationId, PHONE_LOOKBACK_MESSAGES).catch(() => []);
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== 'user') continue;
    const phone = extractPhone(messages[i].content);
    if (phone) return phone;
  }

  const snapshot = await db
    .collection(CONVERSATIONS_COLLECTION)
    .doc(conversationId)
    .get()
    .catch(() => null);
  return snapshot?.exists ? extractPhone(String(snapshot.data()?.customerPhone ?? '')) : null;
}

export interface LeadConversation {
  id: string;
  channel: string;
  customerName?: string | null;
}

/**
 * Records the basket start_order just showed the customer.
 *
 * With an open lead the lead takes it. Without one, a lead is raised only if
 * the customer has already given a phone in this conversation; otherwise the
 * basket waits on the thread until they do (openLeadFromPendingBasket).
 */
export async function recordOrderBasket(
  db: any,
  conversation: LeadConversation,
  items: ChatLeadItemInput[],
): Promise<void> {
  const open = await findOpenLead(db, conversation.id);
  if (open) {
    // Replaced, not appended. What arrives here is the whole basket as the
    // customer was just shown it — already merged with what was set aside
    // earlier — so appending would put every existing line in a second time.
    await updateChatLead(db, open.id, { items });
    return;
  }

  const phone = await phoneForNewLead(db, conversation.id);
  if (!phone) {
    await writePendingBasket(db, conversation.id, items);
    return;
  }

  await createChatLead(db, {
    type: 'order',
    conversationId: conversation.id,
    channel: conversation.channel,
    // The profile name, when the channel gives one; the customer may still
    // supply their own, which captureContactDetails will not overwrite.
    customerName: conversation.customerName ?? '',
    customerPhone: phone,
    address: '',
    note: '',
    items,
  });
  await clearPendingBasket(db, conversation.id);
}

/**
 * The moment a waiting basket becomes a chat request: the customer's message
 * carries a phone number. Returns the new lead's id, or null when there was
 * no basket waiting or no number in the message.
 */
export async function openLeadFromPendingBasket(
  db: any,
  conversation: LeadConversation,
  text: string,
): Promise<string | null> {
  const phone = extractPhone(text);
  if (!phone) {
    return null;
  }

  const items = await readPendingBasket(db, conversation.id);
  if (items.length === 0) {
    return null;
  }

  const leadId = await createChatLead(db, {
    type: 'order',
    conversationId: conversation.id,
    channel: conversation.channel,
    customerName: extractName(text) ?? conversation.customerName ?? '',
    customerPhone: phone,
    address: '',
    note: '',
    items,
  });
  await clearPendingBasket(db, conversation.id);
  return leadId;
}
