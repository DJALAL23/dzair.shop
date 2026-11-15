/**
 * Meta's regions in Algeria, and the wilayas they are.
 *
 * Meta still draws Algeria as the 48 wilayas of 1984, named in English with
 * " Province" ("Algiers Province", "El Taref Province"), plus "Unknown" for
 * impressions it could not place. Wocart draws the 69 wilayas of law 26-06.
 * To set Meta's spend in a region beside the orders from it, every wilaya
 * created since (2019 and 2026) is counted in the 1984 wilaya it was cut
 * from: an order from Timimoun (49) belongs to Meta's "Adrar Province".
 */

import { placeKey } from "../../places";

/** Meta's region name for each 1984 wilaya, as its answers write it (checked on real accounts, 2026-11-15). */
export const META_REGION_NAMES: Readonly<Record<number, string>> = {
  1: "Adrar Province",
  2: "Chlef Province",
  3: "Laghouat Province",
  4: "Oum El Bouaghi Province",
  5: "Batna Province",
  6: "Béjaïa Province",
  7: "Biskra Province",
  8: "Béchar Province",
  9: "Blida Province",
  10: "Bouïra Province",
  11: "Tamanrasset Province",
  12: "Tébessa Province",
  13: "Tlemcen Province",
  14: "Tiaret Province",
  15: "Tizi Ouzou Province",
  16: "Algiers Province",
  17: "Djelfa Province",
  18: "Jijel Province",
  19: "Sétif Province",
  20: "Saïda Province",
  21: "Skikda Province",
  22: "Sidi Bel Abbès Province",
  23: "Annaba Province",
  24: "Guelma Province",
  25: "Constantine Province",
  26: "Médéa Province",
  27: "Mostaganem Province",
  28: "M'Sila Province",
  29: "Mascara Province",
  30: "Ouargla Province",
  31: "Oran Province",
  32: "El Bayadh Province",
  33: "Illizi Province",
  34: "Bordj Bou Arréridj Province",
  35: "Boumerdès Province",
  36: "El Taref Province",
  37: "Tindouf Province",
  38: "Tissemsilt Province",
  39: "El Oued Province",
  40: "Khenchela Province",
  41: "Souk Ahras Province",
  42: "Tipaza Province",
  43: "Mila Province",
  44: "Aïn Defla Province",
  45: "Naâma Province",
  46: "Aïn Témouchent Province",
  47: "Ghardaïa Province",
  48: "Relizane Province",
};

/** The 1984 wilaya each later wilaya was cut from (2019: 49–58; law 26-06: 59–69). Proven against the communes' own filings. */
export const HISTORIC_PARENT: Readonly<Record<number, number>> = {
  49: 1, 50: 1, 51: 7, 52: 8, 53: 11, 54: 11, 55: 30, 56: 33, 57: 39, 58: 47,
  59: 3, 60: 5, 61: 7, 62: 12, 63: 13, 64: 14, 65: 17, 66: 17, 67: 26, 68: 28, 69: 32,
};

/** The 1984 wilaya a wilaya belongs to, as Meta draws Algeria; null when it is not a wilaya. */
export function historicWilaya(wilayaId: number): number | null {
  if (!Number.isInteger(wilayaId)) return null;
  if (wilayaId >= 1 && wilayaId <= 48) return wilayaId;
  return HISTORIC_PARENT[wilayaId] ?? null;
}

const byKey = new Map<string, number>();
for (const [id, name] of Object.entries(META_REGION_NAMES)) byKey.set(placeKey(name), Number(id));

/** The 1984 wilaya of a Meta region name, or null for "Unknown", another country's region or a name not seen before. */
export function wilayaOfRegion(region: string): number | null {
  return byKey.get(placeKey(region)) ?? null;
}
