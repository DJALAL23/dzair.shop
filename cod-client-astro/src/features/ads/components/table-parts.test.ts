import { describe, expect, it } from "vitest";
import { formatAdDinars } from "./table-parts";

describe("formatAdDinars", () => {
  it("shows dinars to the centime, as a card statement does", () => {
    expect(formatAdDinars(14.08 * 280, "en")).toBe("3,942.40 DA");
    expect(formatAdDinars(4_550.976864, "en")).toBe("4,550.98 DA");
    expect(formatAdDinars(-119.83, "en")).toBe("-119.83 DA");
  });

  it("keeps a whole amount whole", () => {
    expect(formatAdDinars(1_288, "en")).toBe("1,288 DA");
    expect(formatAdDinars(1_287.999, "en")).toBe("1,288 DA");
    expect(formatAdDinars(0, "en")).toBe("0 DA");
    expect(formatAdDinars(-0.001, "en")).not.toBe("-0 DA");
  });

  it("never shows a cost under a centime as 0", () => {
    expect(formatAdDinars(0.004, "en")).toBe("0.004 DA");
  });

  it("writes the number the way each language does", () => {
    expect(formatAdDinars(3_942.4, "fr")).toMatch(/^3\s?942,40 DA$/u);
    expect(formatAdDinars(3_942.4, "ar")).toMatch(/^3.942,40 DA$/u);
  });
});
