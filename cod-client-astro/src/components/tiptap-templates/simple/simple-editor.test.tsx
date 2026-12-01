// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/features/products/editor-image-upload", () => ({ uploadDescriptionImage: vi.fn() }));

import { SimpleEditor } from "./simple-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.localStorage.setItem("locale", "en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

const shown = () => document.querySelector(".simple-editor")?.textContent ?? "";

async function render(value: string, onChange = vi.fn()) {
  await act(async () => root.render(<SimpleEditor value={value} onChange={onChange} />));
  return onChange;
}

describe("SimpleEditor", () => {
  it("shows a value given from outside, as when another language's tab opens", async () => {
    await render("<p>Garde votre boisson froide.</p>");
    expect(shown()).toBe("Garde votre boisson froide.");
    const onChange = await render("<p>Keeps drinks cold.</p>");
    expect(shown()).toBe("Keeps drinks cold.");
    await render("");
    expect(shown()).toBe("");
    expect(onChange).not.toHaveBeenCalled();
  });
});
