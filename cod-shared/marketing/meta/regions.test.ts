import { describe, expect, it } from "vitest";
import { COMMUNE_ROWS } from "../../places/algeria";
import { WILAYAS } from "../../places";
import { HISTORIC_PARENT, historicWilaya, META_REGION_NAMES, wilayaOfRegion } from "./regions";
import { regionDayOf } from "./insights";
import { rowsOf } from "./fixtures";

describe("Meta's regions", () => {
  it("are every 1984 wilaya, each once", () => {
    expect(Object.keys(META_REGION_NAMES).map(Number)).toEqual(Array.from({ length: 48 }, (_, i) => i + 1));
    expect(new Set(Object.values(META_REGION_NAMES)).size).toBe(48);
  });

  it("name every region the real accounts spent in, except Unknown", () => {
    const names = new Set([...rowsOf("usd-sales-regions"), ...rowsOf("dzd-leads-regions")].map((row) => regionDayOf(row)!.region));
    expect(names.size).toBe(49);
    for (const name of names) {
      if (name === "Unknown") expect(wilayaOfRegion(name)).toBeNull();
      else expect(wilayaOfRegion(name), name).not.toBeNull();
    }
  });

  it("find a wilaya whatever the accents or case", () => {
    expect(wilayaOfRegion("Algiers Province")).toBe(16);
    expect(wilayaOfRegion("Bouira Province")).toBe(10);
    expect(wilayaOfRegion("BÉJAÏA PROVINCE")).toBe(6);
    expect(wilayaOfRegion("El Taref Province")).toBe(36);
    expect(wilayaOfRegion("Tunis Governorate")).toBeNull();
    expect(wilayaOfRegion("")).toBeNull();
  });

  it("bear the same name as Wocart's wilaya, apart from Meta's English for a few", () => {
    const english: Record<number, string> = { 16: "Alger", 36: "El Tarf", 10: "Bouira" };
    for (const [id, metaName] of Object.entries(META_REGION_NAMES)) {
      const ours = WILAYAS.find((w) => w.id === Number(id))!.name;
      const stem = metaName.replace(/ Province$/, "");
      if (english[Number(id)]) expect(ours).toBe(english[Number(id)]);
      else expect(stem).toBe(ours);
    }
  });
});

describe("historicWilaya", () => {
  it("keeps a 1984 wilaya and gives a later one its parent", () => {
    expect(historicWilaya(16)).toBe(16);
    expect(historicWilaya(49)).toBe(1);
    expect(historicWilaya(68)).toBe(28);
    expect(historicWilaya(0)).toBeNull();
    expect(historicWilaya(70)).toBeNull();
    expect(historicWilaya(1.5)).toBeNull();
  });

  it("covers every wilaya Wocart knows", () => {
    for (const w of WILAYAS) expect(historicWilaya(w.id), w.name).not.toBeNull();
    expect(Object.keys(HISTORIC_PARENT).map(Number)).toEqual(WILAYAS.filter((w) => w.id > 48).map((w) => w.id));
  });

  it("is proven by the communes: every commune of a later wilaya was filed under its parent, and under no other 1984 wilaya", () => {
    for (const [id, wilayaId, name, , alsoUnder] of COMMUNE_ROWS) {
      const historic = alsoUnder.filter((n) => n <= 48);
      if (wilayaId > 48) expect(historic, `${id} ${name}`).toEqual([HISTORIC_PARENT[wilayaId]]);
      else expect(historic.filter((n) => n !== wilayaId), `${id} ${name}`).toEqual([]);
    }
  });
});
