import { describe, it, expect, vi } from "vitest";

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "SERVER_TIME" },
}));

import {
  assignOrderNumber,
  formatOrderNumber,
  orderDateKey,
  reserveOrderNumber,
} from "../../../api/_lib/orderNumber";

/** In-memory Admin-SDK stand-in: documents by path, transactions run serially. */
function fakeDb(initial: Record<string, Record<string, unknown>> = {}) {
  const docs: Record<string, Record<string, unknown>> = { ...initial };
  const ref = (path: string) => ({ path });
  const db = {
    docs,
    collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
    runTransaction: async <T>(fn: (t: unknown) => Promise<T>): Promise<T> => {
      const t = {
        get: async (r: { path: string }) => ({
          exists: r.path in docs,
          data: () => docs[r.path],
        }),
        set: (r: { path: string }, data: Record<string, unknown>) => {
          docs[r.path] = data;
        },
        update: (r: { path: string }, data: Record<string, unknown>) => {
          docs[r.path] = { ...docs[r.path], ...data };
        },
      };
      return fn(t);
    },
  };
  return db;
}

const MORNING = new Date("2026-11-29T02:00:00.000Z"); // 10:00 in Ulaanbaatar

describe("formatOrderNumber", () => {
  it("is ORD-YYMMDD-NNN", () => {
    expect(formatOrderNumber("261129", 1)).toBe("ORD-261129-001");
    expect(formatOrderNumber("261129", 42)).toBe("ORD-261129-042");
  });

  it("grows past three digits rather than truncating", () => {
    expect(formatOrderNumber("261129", 1000)).toBe("ORD-261129-1000");
  });
});

describe("orderDateKey", () => {
  it("dates the number in Ulaanbaatar, not UTC", () => {
    // 23:30 UTC is already the next morning in Ulaanbaatar (UTC+8).
    expect(orderDateKey(new Date("2026-11-28T23:30:00.000Z"))).toBe("261129");
    expect(orderDateKey(MORNING)).toBe("261129");
  });
});

describe("reserveOrderNumber", () => {
  it("starts each day at 001 and counts up", async () => {
    const db = fakeDb();

    expect((await reserveOrderNumber(db, MORNING)).orderNumber).toBe("ORD-261129-001");
    expect((await reserveOrderNumber(db, MORNING)).orderNumber).toBe("ORD-261129-002");
    expect(db.docs["counters/orders"]).toMatchObject({ lastNumber: 2, date: "261129" });
  });

  it("restarts the sequence on a new day", async () => {
    const db = fakeDb({ "counters/orders": { lastNumber: 57, date: "261128" } });

    const issued = await reserveOrderNumber(db, MORNING);

    expect(issued).toEqual({ orderNumber: "ORD-261129-001", sequence: 1, dateKey: "261129" });
  });
});

describe("assignOrderNumber", () => {
  it("numbers a storefront order saved without one", async () => {
    const db = fakeDb({
      "counters/orders": { lastNumber: 4, date: "261129" },
      "orders/o1": { status: "new" },
    });

    const number = await assignOrderNumber(db, { path: "orders/o1" }, MORNING);

    expect(number).toBe("ORD-261129-005");
    expect(db.docs["orders/o1"]).toMatchObject({ orderNumber: "ORD-261129-005", orderSequence: 5 });
  });

  it("keeps the number on a retry instead of issuing another", async () => {
    const db = fakeDb({ "orders/o1": { status: "new" } });

    const first = await assignOrderNumber(db, { path: "orders/o1" }, MORNING);
    const second = await assignOrderNumber(db, { path: "orders/o1" }, MORNING);

    expect(second).toBe(first);
    expect(db.docs["counters/orders"]).toMatchObject({ lastNumber: 1 });
  });

  it("replaces a number the browser wrote itself", async () => {
    // Without `orderSequence` the number did not come from the counter.
    const db = fakeDb({ "orders/o1": { status: "new", orderNumber: "ORD-261129-001" } });

    await assignOrderNumber(db, { path: "orders/o1" }, MORNING);
    const counter = db.docs["counters/orders"];

    expect(counter).toMatchObject({ lastNumber: 1 });
    expect(db.docs["orders/o1"]).toMatchObject({ orderSequence: 1 });
  });
});
