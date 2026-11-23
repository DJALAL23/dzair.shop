// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ duplicateProduct: vi.fn() }));
const notify = vi.hoisted(() => ({ flashSuccess: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/features/products/api", () => api);
vi.mock("@/lib/notify", () => ({ notify }));

import { DuplicateProductDialog } from "./DuplicateProductDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const assign = vi.fn();

beforeEach(() => {
  window.localStorage.setItem("locale", "en");
  Object.defineProperty(window, "location", { value: { ...window.location, assign }, configurable: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

const button = (label: string) => [...document.body.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label) as HTMLButtonElement;
const nameBox = () => document.body.querySelector<HTMLInputElement>("form#duplicate-product input")!;

function type(input: HTMLInputElement, text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function open(onClose = vi.fn()) {
  act(() => root.render(<DuplicateProductDialog product={{ id: "p 1", name: "Robe" }} onClose={onClose} />));
  return onClose;
}

describe("duplicating a product", () => {
  it("says what the copy will be before it is made, with a name ready to change", () => {
    open();
    expect(nameBox().value).toBe("Robe (copy)");
    const text = document.body.textContent ?? "";
    expect(text).toContain("Saved as a draft");
    expect(text).toContain("Stock starts at 0");
    expect(text).toContain("Reviews, offers and order history stay with the original");
  });

  it("makes the copy with the name typed, then opens it to finish", async () => {
    api.duplicateProduct.mockResolvedValue({ id: "copy 1" });
    open();
    type(nameBox(), "  Robe longue ");
    await act(async () => button("Create the draft").click());
    expect(api.duplicateProduct).toHaveBeenCalledWith("p 1", "Robe longue");
    expect(notify.flashSuccess).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith("/products/copy%201/edit");
  });

  it("cannot be made without a name", () => {
    open();
    type(nameBox(), "   ");
    expect(button("Create the draft").disabled).toBe(true);
  });

  it("a failure is said in the dialog, which stays open to try again", async () => {
    api.duplicateProduct.mockRejectedValue(Object.assign(new Error("raw"), { code: "PRODUCT_NOT_FOUND" }));
    const onClose = open();
    await act(async () => button("Create the draft").click());
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(button("Create the draft").disabled).toBe(false);
  });
});
