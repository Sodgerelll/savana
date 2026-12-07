// Turns a chat conversation into a real order.
//
// The storefront's createOrder lives in src/lib/orders.ts and runs on the
// Firebase Web SDK in the browser, which a webhook cannot use. This writes the
// same document with the Admin SDK, so an order placed in Messenger lands in
// the same Orders list as one placed on the site — same shape, same number
// series, same Bonum payment record — instead of in a parallel world an admin
// has to reconcile by hand.
//
// The one addition is `chat`, which records where the order came from so the
// payment webhook can tell that customer, on their own channel, that it landed.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { bonumCallbackUrl, bonumPost } from '../../bonum/_client.js';
import { notifyNewOrder } from '../../_lib/pushNotify.js';
import { reserveOrderNumber } from '../../_lib/orderNumber.js';
import { discountedPrice, type StorefrontContext } from './buildPrompt.js';
import type { ChatChannel } from './conversation.js';
import { findCatalogueProduct, resolveVariant } from './catalogueMatch.js';
import { clearPendingBasket, createChatLead, findOpenLead, readBasket, updateChatLead } from './leads.js';
import {
  BelowDeliveryMinimumError,
  NothingToOrderError,
  NotEnoughStockError,
  SoldOutError,
  VariantRequiredError,
} from './tools.js';


const ORDERS_COLLECTION = 'orders';
const ORDER_SCHEMA_VERSION = 1;
const INVOICE_TTL_SECONDS = 3600;

/** Mirrors OrderSource in src/lib/orders.ts, which firestore.rules also validates. */
const CHANNEL_TO_SOURCE: Record<string, string> = {
  facebook: 'messenger',
  instagram: 'instagram',
  widget: 'web',
};

export interface ChatOrderItem {
  productId: number;
  name: string;
  category: string;
  image: string | null;
  variant: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface ChatOrderCustomer {
  fullName: string;
  phoneNumber: string;
  note: string;
}

export type VatMode = 'none' | 'included' | 'added';

/** Matches VAT_RATE in src/lib/vat.ts. */
const VAT_RATE = 0.1;

/** Mirrors calculateVat in src/lib/vat.ts, so both channels split tax the same way. */
export function vatFor(base: number, mode: VatMode): number {
  if (base <= 0) return 0;
  if (mode === 'included') return Math.round(base - base / (1 + VAT_RATE));
  if (mode === 'added') return Math.round(base * VAT_RATE);
  return 0;
}

export interface CreateChatOrderInput {
  channel: string;
  conversationId: string;
  externalUserId: string | null;
  customer: ChatOrderCustomer;
  /** Free text as the customer typed it; a chat cannot ask for five fields. */
  address: string;
  items: ChatOrderItem[];
  shippingFee: number;
  /** Order value at or above which delivery is free. 0 disables the rule. */
  freeShippingThreshold: number;
  /** Shop-wide НӨАТ policy, stamped on exactly as the storefront checkout stamps it. */
  vatMode: VatMode;
  /** Smallest order the shop will deliver. 0 means it delivers any order. */
  minOrderForDelivery: number;
}


export interface CreatedChatOrder {
  id: string;
  orderNumber: string;
  subtotal: number;
  shippingFee: number;
  grandTotal: number;
  /** Bonum's hosted payment page, offered to the customer as a button. */
  payUrl: string;
}

/**
 * What delivery costs on this order. The shop's own answer to "how much is
 * delivery" promises it free above a threshold, so the same rule has to reach
 * the invoice — a bot that promises one number and charges another is worse
 * than one that never mentioned it.
 */
export function shippingFeeFor(subtotal: number, fee: number, threshold: number): number {
  if (threshold > 0 && subtotal >= threshold) {
    return 0;
  }
  return fee;
}

export async function createChatOrder(
  db: any,
  input: CreateChatOrderInput,
  now = new Date(),
): Promise<CreatedChatOrder> {
  if (input.items.length === 0) {
    throw new Error('Захиалгад бүтээгдэхүүн байхгүй байна.');
  }

  const ref = db.collection(ORDERS_COLLECTION).doc();

  const subtotal = input.items.reduce((sum, item) => sum + item.lineTotal, 0);

  // Checked before the invoice exists, not after: the shop says it delivers
  // above a figure, and an order it will not fulfil is worse than none.
  if (input.minOrderForDelivery > 0 && subtotal < input.minOrderForDelivery) {
    throw new BelowDeliveryMinimumError(String(input.minOrderForDelivery));
  }

  const shippingFee = shippingFeeFor(subtotal, input.shippingFee, input.freeShippingThreshold);
  // Same arithmetic as the checkout: "included" leaves the charged total alone
  // and only records how much of it is tax, "added" bills it on top. Delivery
  // stays outside the tax either way.
  const vatAmount = vatFor(subtotal, input.vatMode);
  const grandTotal = subtotal + shippingFee + (input.vatMode === 'added' ? vatAmount : 0);

  // Same daily series as the storefront (api/_lib/orderNumber.ts). Reserved
  // only once the order is known to be valid, so a refused basket burns no
  // number; a failed invoice leaves a gap, never a duplicate.
  const { orderNumber, sequence: orderSequence } = await reserveOrderNumber(db, now);

  // The invoice is raised before the order is written: an order that exists
  // with no way to pay for it is worse than one that was never created.
  const invoice = await bonumPost<{ invoiceId: string; followUpLink: string }>(
    '/bonum-gateway/ecommerce/invoices',
    {
      amount: grandTotal,
      // The document id doubles as the Bonum transactionId, which is how the
      // payment webhook finds this order again.
      transactionId: ref.id,
      // The statement should say what the money was for. The order number is
      // what an admin searches by; the channel is what tells them where to look
      // for the conversation behind it.
      description: `${orderNumber} · ${CHANNEL_TO_SOURCE[input.channel] ?? 'messenger'}`,
      callback: bonumCallbackUrl(),
      expiresIn: INVOICE_TTL_SECONDS,
    },
  );

  await ref.set({
    orderNumber,
    orderSequence,
    schemaVersion: ORDER_SCHEMA_VERSION,
    status: 'new',
    source: CHANNEL_TO_SOURCE[input.channel] ?? 'messenger',
    isManual: false,
    currency: 'MNT',
    auth: { uid: '', isAnonymous: true, method: 'chat' },
    customer: {
      fullName: input.customer.fullName.trim(),
      phoneNumber: input.customer.phoneNumber.trim(),
      email: null,
      note: input.customer.note.trim(),
    },
    // A chat cannot reasonably ask for region, district, khoroo and street as
    // separate questions, so what the customer typed is kept whole in the field
    // the delivery note actually prints.
    address: {
      region: '',
      districtOrSoum: '',
      khorooOrBag: '',
      streetAddress: input.address.trim(),
      additionalAddress: '',
    },
    items: input.items,
    totals: { subtotal, shippingFee, grandTotal, vatMode: input.vatMode, vatAmount },
    payment: {
      method: 'bonum',
      provider: 'bonum',
      status: 'pending',
      amount: grandTotal,
      qrPayload: invoice.followUpLink,
      invoiceId: invoice.invoiceId,
      paidAt: null,
    },
    // Stock moves when the payment lands, exactly as it does for a web order.
    stockApplied: false,
    // Every line above was priced here from the catalogue, never by the model, and the
    // invoice was raised for exactly these totals — so the paid step books them as they are.
    pricing: { verifiedBy: 'server', verifiedAt: now },
    chat: {
      conversationId: input.conversationId,
      channel: input.channel,
      externalUserId: input.externalUserId,
    },
    createdAt: now,
    updatedAt: now,
  });

  await notifyNewOrder(db, ref.id);

  return { id: ref.id, orderNumber, subtotal, shippingFee, grandTotal, payUrl: invoice.followUpLink };
}

/**
 * Prices the lines a conversation gathered, from the catalogue alone.
 *
 * What the catalogue cannot place is left out and reported in `unmatched`; a
 * sold-out line, too large a quantity, or a sized product whose size is still
 * open throws, because each needs the customer's answer before anything is billed.
 */
export function priceChatLines(
  rawItems: any[],
  storefront: Pick<StorefrontContext, 'products' | 'discounts'>,
): { items: ChatOrderItem[]; unmatched: string[] } {
  /** Lines the catalogue has nothing for. Reported, not thrown. */
  const unmatched: string[] = [];

  const items = rawItems.flatMap((item): ChatOrderItem[] => {
    const name = String(item?.name ?? '').trim();
    const quantity = Math.max(1, Math.floor(Number(item?.quantity) || 1));
    const product = findCatalogueProduct(storefront.products, name, item?.productId);

    // One line the catalogue cannot place used to throw, and the throw took the
    // whole order with it. A real customer lost a five-line order that way —
    // three of the lines were fine, the phone and the address were in, and the
    // last thing they asked was where to send the money. What we cannot place,
    // we leave out and say so; the rest of the order goes through.
    if (!product) {
      unmatched.push(name || '?');
      return [];
    }

    // A size carries its own price, so the base price would be the wrong one
    // for every product sold in more than one.
    // A sized product without a recognised size used to be invoiced at its base
    // price, which for most of them is a different size's figure, and its stock
    // was then moved on the product total rather than on any size. One size is
    // that size; more than one is a question for the customer, not a guess.
    const { variant, needsChoice } = resolveVariant(product.variants, item?.variant);
    if (needsChoice) {
      throw new VariantRequiredError(
        product.name,
        product.variants.filter((entry) => entry.inStock && entry.price > 0).map((entry) => entry.name),
      );
    }

    // The catalogue is the authority on what can be sold, not the conversation:
    // a product can sell out between the carousel and the confirmation.
    if (variant ? !variant.inStock : !product.inStock) {
      throw new SoldOutError(variant ? `${product.name} (${variant.name})` : product.name);
    }
    const available = variant ? variant.stock : product.stock;
    if (available >= 0 && quantity > available) {
      throw new NotEnoughStockError(product.name);
    }

    // Priced exactly as the storefront prices it: the bot announces the
    // discount, so charging the list price would contradict what it just said.
    const listPrice = variant ? variant.price : product.price;
    // A size saved without a price would go on the invoice at 0₮ and the customer
    // would pay only for the rest. Left out and named, like an unknown product.
    if (!(listPrice > 0)) {
      unmatched.push(variant ? `${product.name} (${variant.name})` : product.name);
      return [];
    }
    const unitPrice = discountedPrice(listPrice, storefront.discounts, product.id);

    return [{
      productId: product.id,
      name: product.name,
      category: product.category,
      // The photo is a data URI in Firestore; the order list resolves it the
      // same way the carousel does, from the product id.
      image: null,
      variant: variant?.name ?? null,
      quantity,
      unitPrice,
      lineTotal: unitPrice * quantity,
    }];
  });

  return { items, unmatched };
}

/**
 * Turns what the conversation has gathered into a real order.
 *
 * The items come from the open lead, which start_order has been filling as the
 * customer picks things out; the contact details come from the tool call, where
 * the model has just confirmed them. Prices are read from the catalogue rather
 * than from anything the model produced — a model that hallucinates a price
 * would otherwise hallucinate an invoice.
 */
export async function placeChatOrder(
  db: any,
  storefront: StorefrontContext,
  conversation: { id: string; channel: ChatChannel; externalUserId: string },
  details: { customerName: string; phone: string; address: string; note: string },
) {
  const open = await findOpenLead(db, conversation.id);
  // Without a lead the basket is still waiting on the thread for a phone, which
  // the customer is giving right now.
  const rawItems: any[] = open
    ? (Array.isArray(open.data.items) ? (open.data.items as any[]) : [])
    : await readBasket(db, conversation.id);

  if (rawItems.length === 0) {
    throw new NothingToOrderError('Захиалахыг хүссэн бүтээгдэхүүн бүртгэгдээгүй байна.');
  }

  const { items, unmatched } = priceChatLines(rawItems, storefront);

  if (items.length === 0) {
    throw new NothingToOrderError(
      unmatched.length > 0
        ? `Каталогоос олдсонгүй: ${unmatched.join(', ')}`
        : 'Захиалахыг хүссэн бүтээгдэхүүн бүртгэгдээгүй байна.',
    );
  }

  // Written before the order is attempted: if Bonum is unreachable the customer
  // still ends up in the admin's queue with everything needed to ring them back,
  // rather than as a name and a product. Now that there is a phone, a basket
  // that was waiting for one becomes the request.
  let leadId: string | null = open?.id ?? null;
  if (leadId) {
    await updateChatLead(db, leadId, {
      customerName: details.customerName,
      customerPhone: details.phone,
      address: details.address,
      note: details.note,
    });
  } else {
    leadId = await createChatLead(db, {
      type: 'order',
      conversationId: conversation.id,
      channel: conversation.channel,
      customerName: details.customerName,
      customerPhone: details.phone,
      address: details.address,
      note: details.note,
      items: rawItems,
    });
    await clearPendingBasket(db, conversation.id);
  }

  const order = await createChatOrder(db, {
    channel: conversation.channel,
    conversationId: conversation.id,
    externalUserId: conversation.externalUserId,
    customer: { fullName: details.customerName, phoneNumber: details.phone, note: details.note },
    address: details.address,
    items,
    shippingFee: storefront.shop.shippingFee,
    freeShippingThreshold: storefront.shop.freeShippingThreshold,
    vatMode: storefront.shop.vatMode,
    minOrderForDelivery: storefront.shop.minOrderForDelivery,
  });

  // The lead has become an order, so it leaves the admin's queue — otherwise
  // the same request is processed twice, once from each screen.
  await updateChatLead(db, leadId, {
    status: 'converted',
    convertedOrderId: order.id,
  });

  return { ...order, unmatched };
}

/**
 * Orders placed from one conversation, newest first.
 *
 * Deliberately scoped to the thread rather than to a name or a phone number:
 * order numbers run in sequence and a lookup by anything a stranger could type
 * would hand one customer another's business. Equality only, sorted here, so no
 * composite index is needed for what is at most a handful of rows.
 */
export async function ordersForConversation(
  db: any,
  conversationId: string,
  limit = 5,
): Promise<Array<{ orderNumber: string; status: string; grandTotal: number }>> {
  const snapshot = await db
    .collection(ORDERS_COLLECTION)
    .where('chat.conversationId', '==', conversationId)
    .limit(20)
    .get();

  return (snapshot.docs ?? [])
    .map((doc: any) => {
      const data = doc.data() ?? {};
      return {
        orderNumber: String(data.orderNumber ?? doc.id),
        status: String(data.status ?? 'new'),
        grandTotal: Number(data.totals?.grandTotal ?? 0),
        createdAt: data.createdAt?.toDate?.()?.getTime?.() ?? 0,
      };
    })
    .sort((a: any, b: any) => b.createdAt - a.createdAt)
    .slice(0, limit)
    .map(({ orderNumber, status, grandTotal }: any) => ({ orderNumber, status, grandTotal }));
}
