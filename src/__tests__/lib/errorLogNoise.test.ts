import { describe, expect, it } from "vitest";
import { isChunkLoadError } from "../../lib/chunkReload";
import { isStockRefusal } from "../../pages/admin/adminHelpers";
import { isExpiredInvoiceError } from "../../../api/chat/_lib/orderPaid";

describe("isChunkLoadError", () => {
  it("recognises each browser's wording for a chunk deployed away", () => {
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://x/assets/a.js"))).toBe(true);
    expect(isChunkLoadError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true);
  });

  it("leaves ordinary errors alone", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});

describe("isStockRefusal", () => {
  it("is true for the stock module's coded refusals", () => {
    expect(isStockRefusal(new Error("INSUFFICIENT_STOCK:130"))).toBe(true);
    expect(isStockRefusal(new Error("INSUFFICIENT_STOCK"))).toBe(true);
    expect(isStockRefusal(new Error("MISSING_VARIANT:Тос"))).toBe(true);
    expect(isStockRefusal(new Error("UNKNOWN_VARIANT:50ml"))).toBe(true);
  });

  it("is false for real failures", () => {
    expect(isStockRefusal(new Error("permission-denied"))).toBe(false);
    expect(isStockRefusal("INSUFFICIENT_STOCK:1")).toBe(false);
  });
});

describe("isExpiredInvoiceError", () => {
  it("matches Bonum's expired-invoice answer", () => {
    expect(isExpiredInvoiceError(new Error("Нэхэмжлэхийн хугацаа дууссан байна. Түр хүлээгээд дахин оролдоно уу."))).toBe(true);
    expect(isExpiredInvoiceError(new Error("Invoice expired"))).toBe(true);
  });

  it("does not hide other Bonum failures", () => {
    expect(isExpiredInvoiceError(new Error("Bonum GET /x failed: 500"))).toBe(false);
  });
});
