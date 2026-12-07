import { afterEach, describe, expect, it, vi } from "vitest";
import { isChunkLoadError, withReload } from "../../lib/chunkReload";
import { isIgnorable } from "../../lib/errorLogs";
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

describe("withReload", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes a loaded module through", async () => {
    const module = { default: () => null };
    await expect(withReload(async () => module)()).resolves.toBe(module);
  });

  // Vite resolves the import with undefined once vite:preloadError is cancelled.
  it("never hands React.lazy an undefined module", async () => {
    // No reload possible: a chunk error the boundary shows as a stale build, not "reading 'default'".
    const failed = withReload(async () => undefined as never)();
    await expect(failed).rejects.toSatisfy(isChunkLoadError);

    // Reload possible: stays pending while the page goes.
    const reload = vi.fn();
    vi.stubGlobal("window", { sessionStorage: { getItem: () => null, setItem: () => undefined }, location: { reload } });
    let settled = false;
    void withReload(async () => undefined as never)().then(
      () => (settled = true),
      () => (settled = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
  });
});

describe("isIgnorable", () => {
  it("drops a wallet extension's rejection, recognised by its stack", () => {
    const stack = "i: Failed to connect to MetaMask\n    at Object.connect (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js:9:5361)";
    expect(isIgnorable("Failed to connect to MetaMask", stack)).toBe(true);
    expect(isIgnorable("Something broke", "at x (chrome-extension://abc/inpage.js:1:1)")).toBe(true);
  });

  it("keeps our own failures", () => {
    expect(isIgnorable("Cannot read properties of undefined (reading 'default')", "at ot (https://www.savana.mn/assets/vendor.js:1:4155)")).toBe(false);
  });
});
