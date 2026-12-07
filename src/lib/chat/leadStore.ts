import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  type DocumentData,
  type FirestoreError,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "../firebase";
import { createSale, type SaleChannel, type SaleItemPayload } from "../sales";
import { DEFAULT_ADDRESS_REGION } from "../checkoutAddress";
import { applyDiscount, isDiscountActive, localDateKey } from "../storefrontHelpers";
import { calculateVat, normalizeVatMode, type VatMode } from "../vat";
import type { Discount } from "../../data/products";

import {
  CHAT_COLLECTIONS,
  type ChatChannel,
  type ChatLeadItem,
  type ChatLeadRecord,
  type ChatLeadStatus,
  type ChatLeadType,
} from "./types";

const LEAD_PAGE_SIZE = 100;

const leadsRef = collection(db, CHAT_COLLECTIONS.LEADS);

/**
 * Chat channel → the SaleChannel the ledger records it under.
 *
 * Chat orders become **sales**, not orders: in this codebase `orders` is the
 * storefront checkout (Bonum QR) and everything taken elsewhere — store,
 * messenger, phone — belongs to the Sales module, which already posts VAT,
 * COGS and the journal entry.
 */
const CHANNEL_TO_SALE_CHANNEL: Record<ChatChannel, SaleChannel> = {
  facebook: "messenger",
  instagram: "instagram",
  widget: "other",
  admin_test: "other",
};

function parseTimestamp(value: unknown) {
  if (typeof value === "string") {
    return value;
  }

  if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof value.toDate === "function"
  ) {
    return value.toDate().toISOString();
  }

  return null;
}

function asLeadType(value: unknown): ChatLeadType {
  return value === "inquiry" || value === "complaint" || value === "callback" ? value : "order";
}

function asLeadStatus(value: unknown): ChatLeadStatus {
  return value === "processing" || value === "converted" || value === "dismissed" ? value : "new";
}

function asChannel(value: unknown): ChatChannel {
  return value === "instagram" || value === "widget" || value === "admin_test" ? value : "facebook";
}

function deserializeItems(value: unknown): ChatLeadItem[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map((entry) => {
    const row = (entry ?? {}) as Record<string, unknown>;
    const quantity = Number(row.quantity);
    return {
      productId: typeof row.productId === "number" ? row.productId : null,
      name: String(row.name ?? ""),
      variant: typeof row.variant === "string" ? row.variant : null,
      quantity: Number.isFinite(quantity) && quantity > 0 ? Math.floor(quantity) : 1,
    };
  });
}

function deserializeLead(snapshot: QueryDocumentSnapshot<DocumentData>): ChatLeadRecord {
  const data = snapshot.data() as Record<string, unknown>;

  return {
    id: snapshot.id,
    schemaVersion: Number(data.schemaVersion ?? 1),
    type: asLeadType(data.type),
    status: asLeadStatus(data.status),
    conversationId: String(data.conversationId ?? ""),
    channel: asChannel(data.channel),
    customerName: String(data.customerName ?? ""),
    customerPhone: String(data.customerPhone ?? ""),
    address: String(data.address ?? ""),
    note: String(data.note ?? ""),
    items: deserializeItems(data.items),
    convertedOrderId: typeof data.convertedOrderId === "string" ? data.convertedOrderId : null,
    createdAt: parseTimestamp(data.createdAt),
    updatedAt: parseTimestamp(data.updatedAt),
  };
}

export function subscribeToChatLeads({
  onData,
  onError,
}: {
  onData: (leads: ChatLeadRecord[]) => void;
  onError?: (error: FirestoreError) => void;
}) {
  return onSnapshot(
    query(leadsRef, orderBy("createdAt", "desc"), limit(LEAD_PAGE_SIZE)),
    (snapshot) => {
      onData(snapshot.docs.map((documentSnapshot) => deserializeLead(documentSnapshot)));
    },
    onError,
  );
}

export async function setChatLeadStatus(id: string, status: ChatLeadStatus): Promise<void> {
  await updateDoc(doc(leadsRef, id), { status, updatedAt: serverTimestamp() });
}

export async function deleteChatLead(id: string): Promise<void> {
  await deleteDoc(doc(leadsRef, id));
}

export interface LeadConversionResult {
  saleId: string;
  saleNumber: string;
}

export class LeadConversionError extends Error {}

/** The catalogue fields a lead is priced from. */
export interface LeadCatalogProduct {
  id: number;
  name: string;
  price: number;
  category: string;
  images: string[];
  status?: string;
  variants?: Array<{ name: string; price?: number | null }>;
}

/**
 * The shop settings a converted lead is billed by — the same ones the checkout and the
 * bot's own orders use (api/_lib/orderPricing.ts, api/chat/_lib/chatOrder.ts), so the sale
 * says what the customer was told in the chat.
 */
export interface LeadPricingSettings {
  shippingFee: number;
  freeShippingThreshold?: number;
  vatMode?: VatMode;
  discounts?: Discount[];
  /** `YYYY-MM-DD`, local. Defaults to today. */
  today?: string;
}

/** The lowest price any of the product's discounts running today leaves. */
function discountedPrice(listPrice: number, productId: number, discounts: Discount[], today: string): number {
  let best = listPrice;
  for (const discount of discounts) {
    if (discount.productId !== productId || !isDiscountActive(discount, today)) continue;
    best = Math.min(best, applyDiscount(listPrice, discount));
  }
  return best;
}

/**
 * Prices the lead's items against the live catalog.
 *
 * The lead only records what the customer asked for by name — what it costs is
 * decided here, at conversion time, so a stale chat cannot lock in an old price.
 *
 * Mirrors the server's pricing: a sized product is charged at its size's price (its own
 * base price is often a different size's figure), and today's discount applies. A size
 * that cannot be settled — none named on a product sold in several, or one the catalogue
 * no longer has — throws, because guessing it would bill the wrong amount.
 */
export function priceLeadItems(
  items: ChatLeadItem[],
  products: LeadCatalogProduct[],
  discounts: Discount[] = [],
  today: string = localDateKey(),
): { priced: SaleItemPayload[]; unmatched: string[] } {
  const priced: SaleItemPayload[] = [];
  const unmatched: string[] = [];

  for (const item of items) {
    const match = products.find(
      (product) =>
        (item.productId !== null && product.id === item.productId) ||
        product.name.toLowerCase() === item.name.trim().toLowerCase(),
    );

    if (!match || match.status === "inactive") {
      unmatched.push(item.name);
      continue;
    }

    const variants = Array.isArray(match.variants) ? match.variants : [];
    let variantName = item.variant?.trim() ? item.variant.trim() : null;
    let listPrice = Number(match.price ?? 0);

    if (!variantName && variants.length > 0) {
      if (variants.length !== 1) {
        throw new LeadConversionError(
          `"${match.name}" — хэмжээ сонгогдоогүй байна (${variants.map((v) => v.name).join(", ")}). ` +
            "Борлуулалт хэсгээс гараар бүртгэнэ үү.",
        );
      }
      variantName = variants[0].name;
    }

    if (variantName) {
      const variant = variants.find((entry) => entry.name === variantName);
      if (!variant) {
        throw new LeadConversionError(`"${match.name}" — "${variantName}" хэмжээ каталогт олдсонгүй.`);
      }
      listPrice = Number(variant.price ?? match.price ?? 0);
    }

    if (!Number.isFinite(listPrice) || listPrice <= 0) {
      unmatched.push(item.name);
      continue;
    }

    listPrice = Math.round(listPrice);
    const unitPrice = discountedPrice(listPrice, match.id, discounts, today);

    priced.push({
      productId: match.id,
      name: match.name,
      category: match.category,
      image: match.images[0] ?? null,
      variant: variantName,
      quantity: item.quantity,
      unitPrice,
      ...(unitPrice < listPrice ? { originalUnitPrice: listPrice } : {}),
      lineTotal: unitPrice * item.quantity,
    });
  }

  return { priced, unmatched };
}

/**
 * Converts a reviewed lead into a sale.
 *
 * Deliberately admin-triggered: a misparsed conversation must never post to the
 * ledger on its own. The sale is created at status `new` (unsettled), so the
 * admin still confirms payment through the normal Sales flow before anything
 * reaches the journal.
 *
 * The sale and the lead's "converted" mark are written in one transaction, which
 * also re-reads the lead: two admins (or two tabs) converting the same lead get
 * one sale, and a failure leaves neither half behind.
 */
export async function convertLeadToSale(
  lead: ChatLeadRecord,
  products: LeadCatalogProduct[],
  actor: { uid: string; name: string },
  /** From the settings document, so a converted lead is billed like a checkout. */
  pricing: LeadPricingSettings,
): Promise<LeadConversionResult> {
  if (lead.convertedOrderId) {
    throw new LeadConversionError("Энэ хүсэлт аль хэдийн захиалга болсон байна.");
  }
  if (!lead.customerName.trim() || !lead.customerPhone.trim()) {
    throw new LeadConversionError("Нэр болон утасны дугаар дутуу байна.");
  }

  const { priced, unmatched } = priceLeadItems(
    lead.items,
    products,
    pricing.discounts ?? [],
    pricing.today ?? localDateKey(),
  );

  if (unmatched.length > 0) {
    throw new LeadConversionError(`Каталогоос олдоогүй бараа: ${unmatched.join(", ")}`);
  }
  if (priced.length === 0) {
    throw new LeadConversionError("Хүсэлтэд бүтээгдэхүүн байхгүй байна.");
  }

  const subtotal = priced.reduce((sum, item) => sum + item.lineTotal, 0);
  const discountTotal = priced.reduce(
    (sum, item) => sum + ((item.originalUnitPrice ?? item.unitPrice) - item.unitPrice) * item.quantity,
    0,
  );
  const threshold = Number(pricing.freeShippingThreshold ?? 0);
  const fee = Math.max(0, Math.round(Number(pricing.shippingFee) || 0));
  const shippingFee = threshold > 0 && subtotal >= threshold ? 0 : fee;
  const vatMode = normalizeVatMode(pricing.vatMode);
  const vatAmount = calculateVat(subtotal, vatMode);
  const grandTotal = subtotal + shippingFee + (vatMode === "added" ? vatAmount : 0);

  const leadRef = doc(leadsRef, lead.id);

  const sale = await createSale({
    status: "new",
    channel: CHANNEL_TO_SALE_CHANNEL[lead.channel],
    paymentMethod: "cash",
    customer: {
      type: "individual",
      fullName: lead.customerName.trim(),
      organizationName: "",
      registrationNumber: "",
      phoneNumber: lead.customerPhone.trim(),
      email: null,
      note: lead.note,
    },
    // The address the customer gave in the chat, kept whole in the field the
    // delivery note prints. It used to be dropped here, so every converted lead
    // reached the driver as a bare "Улаанбаатар" and somebody had to ring back.
    address: {
      region: DEFAULT_ADDRESS_REGION,
      districtOrSoum: "",
      khorooOrBag: "",
      streetAddress: lead.address.trim(),
      additionalAddress: "",
    },
    items: priced,
    totals: {
      subtotal,
      shippingFee,
      grandTotal,
      ...(discountTotal > 0 ? { discountTotal } : {}),
      vatMode,
      vatAmount,
    },
    createdByUid: actor.uid,
    createdByName: actor.name,
  }, {
    guard: async (t) => {
      const snap = await t.get(leadRef);
      if (!snap.exists()) {
        throw new LeadConversionError("Хүсэлт олдсонгүй — устгагдсан байж магадгүй.");
      }
      const data = snap.data() as Record<string, unknown>;
      if (data.status === "converted" || (typeof data.convertedOrderId === "string" && data.convertedOrderId)) {
        throw new LeadConversionError("Энэ хүсэлт аль хэдийн борлуулалт болсон байна.");
      }
    },
    alsoWrite: (t, saleId) => {
      t.update(leadRef, {
        status: "converted",
        convertedOrderId: saleId,
        updatedAt: serverTimestamp(),
      });
    },
  });

  return { saleId: sale.id, saleNumber: sale.saleNumber };
}
