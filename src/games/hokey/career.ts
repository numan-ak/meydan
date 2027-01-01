// The career ladder: six rivals, each a style of play rather than a person. A rival is one of the trained
// brains plus a body (speed, reaction, aim) and a personality: a bias on the learnt values of the ten moves
// (order: L post, goal, R post, L wing, R wing, block, shot, L bank, R bank, rush). Pure data.
import { BODY, type Body } from "./brain";

export interface Rival {
  id: string; name: [string, string]; style: [string, string];
  /** trained stage (0 rookie … 2 master) */ stage: number;
  body: Body; eps: number; bias: number[]; col: string;
}
const B = (o: Partial<Body>): Body => ({ ...BODY, ...o });
export const RIVALS: Rival[] = [
  { id: "rookie", name: ["Çaylak", "The Rookie"], style: ["Yavaş, sık sık boşa çıkar", "Slow, often out of position"], stage: 0, body: B({ speed: 700, delay: 14, err: 420 }), eps: 0.15, bias: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], col: "#7dff8e" },
  { id: "wall", name: ["Duvar", "The Wall"], style: ["Kalesini bırakmaz, kontraya çıkar", "Sits on its goal, hits on the break"], stage: 1, body: B({ speed: 820, delay: 11 }), eps: 0.05, bias: [0.12, 0.2, 0.12, 0, 0, 0.18, 0, -0.05, -0.05, -0.2], col: "#4ad5ff" },
  { id: "banker", name: ["Bantçı", "The Bank Shot"], style: ["Duvardan vurmayı sever", "Loves a shot off the rail"], stage: 1, body: B({ speed: 880, delay: 10, err: 320 }), eps: 0.04, bias: [0, 0, 0, 0, 0, 0, -0.12, 0.22, 0.22, 0], col: "#ffd23f" },
  { id: "storm", name: ["Fırtına", "The Storm"], style: ["Hep hücumda, çok hızlı", "All-out attack, very fast"], stage: 2, body: B({ speed: 1050, acc: 7000, delay: 9, err: 360 }), eps: 0.03, bias: [-0.1, -0.05, -0.1, 0.05, 0.05, -0.1, 0.18, 0.05, 0.05, 0.22], col: "#ff6a4d" },
  { id: "tactician", name: ["Taktisyen", "The Tactician"], style: ["Sabırlı, açığını kollar", "Patient, waits for your gap"], stage: 2, body: B({ speed: 950, delay: 8, err: 260 }), eps: 0.02, bias: [0.04, 0.08, 0.04, 0.03, 0.03, 0.08, 0.06, 0.06, 0.06, -0.1], col: "#c39bff" },
  { id: "master", name: ["Usta", "The Master"], style: ["Her şeyi yapar, hata yapmaz", "Does everything, rarely errs"], stage: 2, body: B({ speed: 1100, acc: 7500, delay: 7, err: 200 }), eps: 0.01, bias: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], col: "#ff3fd8" },
];

/** Quick-match personalities (over the chosen level). */
export const PERSONAS: { id: string; name: [string, string]; bias: number[] }[] = [
  { id: "bal", name: ["Dengeli", "Balanced"], bias: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "def", name: ["Savunmacı", "Defensive"], bias: RIVALS[1].bias },
  { id: "att", name: ["Saldırgan", "Aggressive"], bias: RIVALS[3].bias },
  { id: "trk", name: ["Bantçı", "Trickster"], bias: RIVALS[2].bias },
];
