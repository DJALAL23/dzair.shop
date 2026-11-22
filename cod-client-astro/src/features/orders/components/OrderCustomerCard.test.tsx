// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OrderCustomerCard } from "./OrderCustomerCard";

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

interface Destination {
  customerName: string;
  phone: string;
  customerEmail: string | null;
  wilayaId: number | null;
  communeId: string | null;
  wilaya: string | null;
  commune: string | null;
  address: string | null;
  deliveryType: "home" | "stop_desk";
  stationCode: string | null;
}

const base: Destination = {
  customerName: "Yacine B.",
  phone: "0551112233",
  customerEmail: null,
  wilayaId: null,
  communeId: null,
  wilaya: "Sidi Bel Abbès",
  commune: "Sidi Bel Abbès",
  address: "Cité 200 logements",
  deliveryType: "home",
  stationCode: null,
};

function render(order: Partial<Destination> = {}) {
  act(() => root.render(<OrderCustomerCard order={{ ...base, ...order } as never} />));
  const rows = [...host.querySelectorAll("dl > div")].map((row) => [row.querySelector("dt")?.textContent, row.querySelector("dd")?.textContent]);
  return { text: host.textContent ?? "", rows, badge: host.querySelector("[data-delivery-type]")?.textContent ?? "" };
}

describe("where an order goes", () => {
  it("names the commune even when it has its wilaya's name", () => {
    expect(render().rows).toEqual([
      ["Wilaya", "Sidi Bel Abbès"],
      ["Commune", "Sidi Bel Abbès"],
      ["Address", "Cité 200 logements"],
    ]);
  });

  it("says it is a home delivery", () => {
    expect(render().badge).toBe("Home delivery");
  });

  it("says it is a stop desk, with the desk's code, and shows no empty address", () => {
    const { badge, rows } = render({ deliveryType: "stop_desk", stationCode: "16A", address: null });
    expect(badge).toBe("Desk pickup· Desk 16A");
    expect(rows.map(([label]) => label)).toEqual(["Wilaya", "Commune"]);
  });

  it("keeps a carrier's long desk id out of sight", () => {
    expect(render({ deliveryType: "stop_desk", stationCode: "0b7e4c1a-2f7d-4a52-9d1e-1f3c5a9b7e21" }).badge).toBe("Desk pickup");
  });

  it("says what was not given instead of a dash", () => {
    const { rows, text } = render({ wilaya: null, commune: null, address: "  " });
    expect(rows).toEqual([
      ["Wilaya", "Not given"],
      ["Commune", "Not given"],
      ["Address", "Not given"],
    ]);
    expect(text).not.toContain("-");
  });

  it("puts the wilaya's number before its name", () => {
    expect(render({ wilayaId: 22 }).rows[0]?.[1]).toMatch(/^22 · /);
  });
});
