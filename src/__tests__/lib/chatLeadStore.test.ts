import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  createSale: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  serverTimestampToken: Symbol("serverTimestamp"),
}));

vi.mock("../../lib/firebase", () => ({ db: {}, auth: { currentUser: null } }));

vi.mock("firebase/firestore", () => ({
  collection: () => ({ __ref: "chat_leads" }),
  doc: (_ref: unknown, id?: string) => ({ id }),
  query: (ref: unknown) => ref,
  orderBy: vi.fn(),
  limit: vi.fn(),
  onSnapshot: vi.fn(),
  serverTimestamp: () => mocks.serverTimestampToken,
  updateDoc: mocks.updateDoc,
  deleteDoc: mocks.deleteDoc,
}));

vi.mock("../../lib/sales", () => ({ createSale: mocks.createSale }));
vi.mock("../../lib/checkoutAddress", () => ({ DEFAULT_ADDRESS_REGION: "Улаанбаатар" }));

import {
  convertLeadToSale,
  LeadConversionError,
  priceLeadItems,
  setChatLeadStatus,
} from "../../lib/chat/leadStore";
import type { ChatLeadRecord } from "../../lib/chat/types";

/** The settings the caller passes in; the module no longer owns them. */
const PRICING = { shippingFee: 8000 };

const CATALOG = [
  { id: 1, name: "Хужирт саван", price: 25000, category: "soap", images: ["https://i/1.jpg"] },
  { id: 2, name: "Ванны давс", price: 18000, category: "bath", images: [] },
];

/** Base price is one size's figure; each size carries its own. */
const SIZED = {
  id: 3,
  name: "Ванны давс",
  price: 13200,
  category: "bath",
  images: [],
  variants: [
    { name: "250г", price: 4400 },
    { name: "1кг", price: 66000 },
  ],
};

function lead(overrides: Partial<ChatLeadRecord> = {}): ChatLeadRecord {
  return {
    id: "lead-1",
    schemaVersion: 1,
    type: "order",
    status: "new",
    conversationId: "c1",
    channel: "facebook",
    customerName: "Батбаяр",
    customerPhone: "99119911",
    address: "",
    note: "",
    items: [{ productId: 1, name: "Хужирт саван", variant: null, quantity: 2 }],
    convertedOrderId: null,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createSale.mockResolvedValue({ id: "sale-1", saleNumber: "SL-2026-00001" });
});

describe("priceLeadItems", () => {
  it("prices a matched product from the live catalog", () => {
    const { priced, unmatched } = priceLeadItems(
      [{ productId: 1, name: "Хужирт саван", variant: null, quantity: 3 }],
      CATALOG,
    );

    expect(unmatched).toEqual([]);
    expect(priced).toEqual([
      {
        productId: 1,
        name: "Хужирт саван",
        category: "soap",
        image: "https://i/1.jpg",
        variant: null,
        quantity: 3,
        unitPrice: 25000,
        lineTotal: 75000,
      },
    ]);
  });

  it("matches by name when the lead has no product id", () => {
    const { priced } = priceLeadItems(
      [{ productId: null, name: "ванны давс", variant: null, quantity: 1 }],
      CATALOG,
    );

    expect(priced[0].productId).toBe(2);
  });

  it("uses the catalog price, not anything stored on the lead", () => {
    const { priced } = priceLeadItems(
      [{ productId: 1, name: "Хужирт саван", variant: null, quantity: 1 }],
      [{ ...CATALOG[0], price: 30000 }],
    );

    expect(priced[0].unitPrice).toBe(30000);
  });

  it("reports products that are no longer in the catalog", () => {
    const { priced, unmatched } = priceLeadItems(
      [{ productId: 99, name: "Байхгүй бараа", variant: null, quantity: 1 }],
      CATALOG,
    );

    expect(priced).toEqual([]);
    expect(unmatched).toEqual(["Байхгүй бараа"]);
  });

  it("treats a zero-priced product as unmatched rather than selling it free", () => {
    const { unmatched } = priceLeadItems(
      [{ productId: 1, name: "Хужирт саван", variant: null, quantity: 1 }],
      [{ ...CATALOG[0], price: 0 }],
    );

    expect(unmatched).toEqual(["Хужирт саван"]);
  });

  it("charges a sized product at the chosen size's price, not its base price", () => {
    const { priced } = priceLeadItems(
      [{ productId: 3, name: "Ванны давс", variant: "1кг", quantity: 2 }],
      [SIZED],
    );

    expect(priced[0]).toMatchObject({ variant: "1кг", unitPrice: 66000, lineTotal: 132000 });
  });

  it("uses the only size when the lead named none", () => {
    const { priced } = priceLeadItems(
      [{ productId: 3, name: "Ванны давс", variant: null, quantity: 1 }],
      [{ ...SIZED, variants: [{ name: "250г", price: 4400 }] }],
    );

    expect(priced[0]).toMatchObject({ variant: "250г", unitPrice: 4400 });
  });

  it("refuses to guess a size when the product comes in several", () => {
    expect(() =>
      priceLeadItems([{ productId: 3, name: "Ванны давс", variant: null, quantity: 1 }], [SIZED]),
    ).toThrow(LeadConversionError);
  });

  it("refuses a size the catalogue no longer has", () => {
    expect(() =>
      priceLeadItems([{ productId: 3, name: "Ванны давс", variant: "5кг", quantity: 1 }], [SIZED]),
    ).toThrow(/5кг/);
  });

  it("treats an inactive product as unmatched", () => {
    const { unmatched } = priceLeadItems(
      [{ productId: 1, name: "Хужирт саван", variant: null, quantity: 1 }],
      [{ ...CATALOG[0], status: "inactive" }],
    );

    expect(unmatched).toEqual(["Хужирт саван"]);
  });

  it("ignores a discount that has ended", () => {
    const { priced } = priceLeadItems(
      [{ productId: 1, name: "Хужирт саван", variant: null, quantity: 1 }],
      CATALOG,
      [{ id: 1, productId: 1, type: "amount", value: 5000, startAt: "2026-11-01", endAt: "2026-11-30", status: "active" }],
      "2026-12-07",
    );

    expect(priced[0].unitPrice).toBe(25000);
    expect(priced[0]).not.toHaveProperty("originalUnitPrice");
  });

  it("keeps a null image when the product has no photo", () => {
    const { priced } = priceLeadItems(
      [{ productId: 2, name: "Ванны давс", variant: null, quantity: 1 }],
      CATALOG,
    );

    expect(priced[0].image).toBeNull();
  });
});

describe("convertLeadToSale", () => {
  const actor = { uid: "admin-1", name: "Сод" };

  it("creates an unsettled sale so payment is still confirmed by hand", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, PRICING);

    expect(mocks.createSale.mock.calls[0][0]).toMatchObject({
      status: "new",
      channel: "messenger",
      paymentMethod: "cash",
    });
  });

  it("routes an Instagram lead to the instagram sale channel", async () => {
    await convertLeadToSale(lead({ channel: "instagram" }), CATALOG, actor, PRICING);

    expect(mocks.createSale.mock.calls[0][0].channel).toBe("instagram");
  });

  it("totals the priced lines and adds the shipping fee", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, PRICING);

    expect(mocks.createSale.mock.calls[0][0].totals).toEqual({
      subtotal: 50000,
      shippingFee: 8000,
      grandTotal: 58000,
      vatMode: "none",
      vatAmount: 0,
    });
  });

  it("carries the customer's name, phone and note onto the sale", async () => {
    await convertLeadToSale(lead({ note: "Оройн цагаар залгана уу" }), CATALOG, actor, PRICING);

    expect(mocks.createSale.mock.calls[0][0].customer).toMatchObject({
      type: "individual",
      fullName: "Батбаяр",
      phoneNumber: "99119911",
      note: "Оройн цагаар залгана уу",
    });
  });

  it("carries the chat address onto the sale", async () => {
    // It used to be dropped, so every converted lead reached the driver as a
    // bare region and somebody had to ring the customer back for the address.
    await convertLeadToSale(
      lead({ address: "СБД, 5-р хороо, 41-р байр 12 тоот" }),
      CATALOG,
      actor,
      PRICING,
    );

    expect(mocks.createSale.mock.calls[0][0].address).toMatchObject({
      streetAddress: "СБД, 5-р хороо, 41-р байр 12 тоот",
    });
  });

  it("leaves the address blank when the chat never got one", async () => {
    // Blank is honest; a half-filled address reads as though it were checked.
    await convertLeadToSale(lead({ address: "   " }), CATALOG, actor, PRICING);

    expect(mocks.createSale.mock.calls[0][0].address.streetAddress).toBe("");
  });

  it("records who converted it", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, PRICING);

    expect(mocks.createSale.mock.calls[0][0]).toMatchObject({
      createdByUid: "admin-1",
      createdByName: "Сод",
    });
  });

  it("marks the lead converted and links the sale in the sale's own transaction", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, PRICING);

    const hooks = mocks.createSale.mock.calls[0][1];
    const t = { update: vi.fn() };
    hooks.alsoWrite(t, "sale-1");

    expect(t.update.mock.calls[0][1]).toMatchObject({
      status: "converted",
      convertedOrderId: "sale-1",
    });
    // Never as a separate write that could fail after the sale exists.
    expect(mocks.updateDoc).not.toHaveBeenCalled();
  });

  it("refuses inside the transaction when another tab already converted the lead", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, PRICING);

    const hooks = mocks.createSale.mock.calls[0][1];
    const t = {
      get: vi.fn().mockResolvedValue({
        exists: () => true,
        data: () => ({ status: "converted", convertedOrderId: "sale-0" }),
      }),
    };

    await expect(hooks.guard(t)).rejects.toBeInstanceOf(LeadConversionError);
  });

  it("refuses inside the transaction when the lead was deleted", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, PRICING);

    const hooks = mocks.createSale.mock.calls[0][1];
    const t = { get: vi.fn().mockResolvedValue({ exists: () => false, data: () => undefined }) };

    await expect(hooks.guard(t)).rejects.toThrow(/олдсонгүй/);
  });

  it("lets a fresh lead through the transaction guard", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, PRICING);

    const hooks = mocks.createSale.mock.calls[0][1];
    const t = { get: vi.fn().mockResolvedValue({ exists: () => true, data: () => ({ status: "new" }) }) };

    await expect(hooks.guard(t)).resolves.toBeUndefined();
  });

  it("waives delivery at the shop's free-shipping threshold, as the bot promised", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, { shippingFee: 8000, freeShippingThreshold: 50000 });

    expect(mocks.createSale.mock.calls[0][0].totals).toMatchObject({
      subtotal: 50000,
      shippingFee: 0,
      grandTotal: 50000,
    });
  });

  it("bills НӨАТ on top in the shop's 'added' mode", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, { shippingFee: 8000, vatMode: "added" });

    expect(mocks.createSale.mock.calls[0][0].totals).toEqual({
      subtotal: 50000,
      shippingFee: 8000,
      grandTotal: 63000,
      vatMode: "added",
      vatAmount: 5000,
    });
  });

  it("records НӨАТ inside the total in 'included' mode without changing it", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, { shippingFee: 8000, vatMode: "included" });

    expect(mocks.createSale.mock.calls[0][0].totals).toMatchObject({
      grandTotal: 58000,
      vatMode: "included",
      vatAmount: 4545,
    });
  });

  it("applies today's discount and records what it saved", async () => {
    await convertLeadToSale(lead(), CATALOG, actor, {
      shippingFee: 8000,
      today: "2026-12-07",
      discounts: [
        { id: 1, productId: 1, type: "percent", value: 20, startAt: "2026-12-01", endAt: "2026-12-31", status: "active" },
      ],
    });

    const input = mocks.createSale.mock.calls[0][0];
    expect(input.items[0]).toMatchObject({ unitPrice: 20000, originalUnitPrice: 25000, lineTotal: 40000 });
    expect(input.totals).toMatchObject({ subtotal: 40000, discountTotal: 10000, grandTotal: 48000 });
  });

  it("returns the new sale id and number", async () => {
    await expect(convertLeadToSale(lead(), CATALOG, actor, PRICING)).resolves.toEqual({
      saleId: "sale-1",
      saleNumber: "SL-2026-00001",
    });
  });

  it("refuses to convert the same lead twice", async () => {
    await expect(
      convertLeadToSale(lead({ convertedOrderId: "sale-9" }), CATALOG, actor, PRICING),
    ).rejects.toBeInstanceOf(LeadConversionError);

    expect(mocks.createSale).not.toHaveBeenCalled();
  });

  it("refuses to convert without a customer name", async () => {
    await expect(convertLeadToSale(lead({ customerName: "  " }), CATALOG, actor, PRICING)).rejects.toThrow(
      /дутуу/,
    );
    expect(mocks.createSale).not.toHaveBeenCalled();
  });

  it("refuses to convert without a phone number", async () => {
    await expect(convertLeadToSale(lead({ customerPhone: "" }), CATALOG, actor, PRICING)).rejects.toThrow(
      /дутуу/,
    );
  });

  it("refuses when a product is no longer in the catalog, naming it", async () => {
    const stale = lead({
      items: [{ productId: 99, name: "Хуучин саван", variant: null, quantity: 1 }],
    });

    await expect(convertLeadToSale(stale, CATALOG, actor, PRICING)).rejects.toThrow(/Хуучин саван/);
    expect(mocks.createSale).not.toHaveBeenCalled();
  });

  it("refuses a lead with no items", async () => {
    await expect(convertLeadToSale(lead({ items: [] }), CATALOG, actor, PRICING)).rejects.toThrow(
      /бүтээгдэхүүн байхгүй/,
    );
  });

  it("does not mark the lead converted when the sale fails", async () => {
    mocks.createSale.mockRejectedValue(new Error("firestore offline"));

    await expect(convertLeadToSale(lead(), CATALOG, actor, PRICING)).rejects.toThrow();
    expect(mocks.updateDoc).not.toHaveBeenCalled();
  });
});

describe("setChatLeadStatus", () => {
  it("writes the status with a server timestamp", async () => {
    await setChatLeadStatus("lead-1", "dismissed");

    expect(mocks.updateDoc.mock.calls[0][1]).toEqual({
      status: "dismissed",
      updatedAt: mocks.serverTimestampToken,
    });
  });
});
