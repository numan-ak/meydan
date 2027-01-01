// Squads: five made-up names per club (fixed labels, no user text), the formation, and the report helpers.
// Pure, no DOM.
import { N } from "./engine";

const SURNAMES = [
  "Yılmaz", "Kaya", "Demir", "Şahin", "Çelik", "Yıldız", "Aydın", "Öztürk", "Arslan", "Doğan", "Kılıç", "Aslan", "Çetin", "Kara",
  "Koç", "Kurt", "Özdemir", "Polat", "Korkmaz", "Erdem", "Tekin", "Aksoy", "Güneş", "Bulut", "Keskin", "Ateş", "Uçar", "Sezer",
  "Tunç", "Bozkurt", "Özkan", "Acar", "Taş", "Avcı", "Uysal", "Ekinci", "Duman", "Işık", "Karaca", "Sönmez", "Yavuz", "Bilgin",
];
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

/** Five names for a club, always the same for the same club, all different. */
export function squad(club: string): string[] {
  let h = hash(club);
  const out: string[] = [];
  while (out.length < N) {
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
    const n = SURNAMES[h % SURNAMES.length];
    if (!out.includes(n)) out.push(n);
  }
  return out;
}
/** The shape the teams play: keeper, two at the back, one in midfield, one up front. */
export const FORMATION = "1-2-1-1";
