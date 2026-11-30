// Order numbers: `ORD-YYMMDD-NNN`, e.g. ORD-261129-001.
//
// One series for every channel — the storefront checkout, Messenger, Instagram and the
// site's chat widget all draw from the same daily counter, so the Orders list reads as one
// sequence however the order arrived. The day is the shop's own (Ulaanbaatar), and the
// sequence restarts at 001 each day. Past 999 the number simply grows a digit.
//
// Numbers are only ever issued here, through the Admin SDK. A shopper's browser cannot be
// trusted with a shared counter (it would need write access to `counters/`, letting anyone
// bump or reset the sequence), so a storefront order is saved without a number and
// api/bonum/invoice.ts gives it one before raising its invoice.

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ORDER_NUMBER_PREFIX = 'ORD';
/** Document id under `counters/`. Server-only: firestore.rules does not list it. */
export const ORDER_COUNTER_ID = 'orders';
const COUNTERS_COLLECTION = 'counters';
const BUSINESS_TIME_ZONE = 'Asia/Ulaanbaatar';
const SEQUENCE_PADDING = 3;

/** `YYMMDD` for the day it is in Ulaanbaatar — not on the host, which on Vercel is UTC. */
export function orderDateKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: BUSINESS_TIME_ZONE,
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const at = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${at('year')}${at('month')}${at('day')}`;
}

export function formatOrderNumber(dateKey: string, sequence: number): string {
  return `${ORDER_NUMBER_PREFIX}-${dateKey}-${String(sequence).padStart(SEQUENCE_PADDING, '0')}`;
}

export interface IssuedOrderNumber {
  orderNumber: string;
  /** Position within the day, 1-based. Stored on the order as `orderSequence`. */
  sequence: number;
  dateKey: string;
}

/** Advances the daily counter inside a transaction the caller already holds. */
async function nextInTransaction(t: any, db: any, now: Date): Promise<IssuedOrderNumber> {
  const counterRef = db.collection(COUNTERS_COLLECTION).doc(ORDER_COUNTER_ID);
  const snap = await t.get(counterRef);
  const dateKey = orderDateKey(now);
  const data = snap.exists ? (snap.data() ?? {}) : {};
  // A new day starts the sequence again at 001.
  const last = data.date === dateKey ? Number(data.lastNumber ?? 0) : 0;
  const sequence = last + 1;

  t.set(counterRef, { lastNumber: sequence, date: dateKey, prefix: ORDER_NUMBER_PREFIX });
  return { orderNumber: formatOrderNumber(dateKey, sequence), sequence, dateKey };
}

/**
 * Reserves the next order number on its own. For an order that does not exist yet (a chat
 * order is written only once its invoice is raised). If what follows fails, the number is
 * simply skipped — a gap in the sequence, never a duplicate.
 */
export async function reserveOrderNumber(db: any, now: Date = new Date()): Promise<IssuedOrderNumber> {
  return db.runTransaction((t: any) => nextInTransaction(t, db, now));
}

/**
 * Gives an existing order its number, unless the server already did. The order and the
 * counter are read and written in one transaction, so a shopper retrying from two tabs
 * still gets one number, and the counter never advances for an order that has one.
 *
 * `orderSequence` is what marks a number as the server's: a shopper can never write that
 * field (firestore.rules), so any `orderNumber` without it is replaced.
 */
export async function assignOrderNumber(
  db: any,
  orderRef: any,
  now: Date = new Date(),
): Promise<string> {
  const { FieldValue } = await import('firebase-admin/firestore');

  return db.runTransaction(async (t: any) => {
    const snap = await t.get(orderRef);
    const data = (snap.exists ? snap.data() : {}) as Record<string, any>;
    if (typeof data.orderSequence === 'number' && typeof data.orderNumber === 'string' && data.orderNumber) {
      return data.orderNumber;
    }

    const issued = await nextInTransaction(t, db, now);
    t.update(orderRef, {
      orderNumber: issued.orderNumber,
      orderSequence: issued.sequence,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return issued.orderNumber;
  });
}
