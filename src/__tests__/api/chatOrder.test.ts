import { describe, it, expect, vi } from "vitest";

vi.mock("../../../api/bonum/_client", () => ({ bonumPost: vi.fn() }));

import { shippingFeeFor, vatFor } from "../../../api/chat/_lib/chatOrder";

describe("shippingFeeFor", () => {
  it("charges the fee below the threshold", () => {
    expect(shippingFeeFor(79_000, 8000, 80_000)).toBe(8000);
  });

  it("waives it at the threshold, not just above it", () => {
    // "80,000₮-өөс дээш" reads as inclusive to a customer, and the cheaper
    // reading is the one that does not turn a promise into a complaint.
    expect(shippingFeeFor(80_000, 8000, 80_000)).toBe(0);
    expect(shippingFeeFor(120_000, 8000, 80_000)).toBe(0);
  });

  it("keeps charging when no threshold is configured", () => {
    // 0 means the shop never promised free delivery, so nothing is given away.
    expect(shippingFeeFor(500_000, 8000, 0)).toBe(8000);
  });
});

describe("vatFor", () => {
  it("adds the tax on top when the shop bills it separately", () => {
    expect(vatFor(100_000, "added")).toBe(10_000);
  });

  it("finds the tax already inside the price when it is included", () => {
    // 110,000 gross carries 10,000 of tax, not 11,000 — the base is what the
    // tax was charged on, and getting this backwards misstates the ledger.
    expect(vatFor(110_000, "included")).toBe(10_000);
  });

  it("is nothing when the shop charges no VAT", () => {
    expect(vatFor(100_000, "none")).toBe(0);
  });

  it("is nothing on an empty or negative base", () => {
    expect(vatFor(0, "added")).toBe(0);
    expect(vatFor(-500, "added")).toBe(0);
  });
});
