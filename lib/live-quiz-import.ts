// Pure parser for the live quiz (ชุดควิซ) Excel import. Same file layout as the tutor bank import (lib/tutor-import.ts),
// so a tutor template with at most 4 choices imports as is; คำอธิบาย / หัวข้อ columns are ignored here.
// No xlsx / DOM imports: safe for client and node --test.
import { answerIndex, cell, key, LABELS } from "./tutor-import.ts";
import { POINTS_DEFAULT, POINTS_MAX, POINTS_MIN, TIME_LIMITS, isValidPoints } from "./live.ts";

export const MAX_QUIZ_IMPORT_ROWS = 200;
// live_quiz_questions allows 2-4 choices; the editor keys them a, b, c, d in order.
const QUIZ_LABELS = LABELS.slice(0, 4);
const CHOICE_IDS = ["a", "b", "c", "d"] as const;

export const QUIZ_TEMPLATE_HEADERS: string[] = ["โจทย์", ...QUIZ_LABELS.map((l) => "ตัวเลือก " + l), "เฉลย", "เวลา (วินาที)", "คะแนน"];
export const QUIZ_TEMPLATE_EXAMPLES: string[][] = [
  ["ข้อใดคือสัญญาณชีพ", "ชีพจร", "สีผม", "", "", "ก", "20", "10"],
  ["ค่าปกติของอุณหภูมิร่างกายคือข้อใด", "30 องศา", "37 องศา", "45 องศา", "", "ข", "", ""],
];

const COLS: Record<string, string[]> = {
  text: ["โจทย์", "โจทย์คำถาม", "คำถาม"],
  answer: ["เฉลย", "คำตอบ"],
  time: ["เวลา", "เวลาวินาที", "เวลาต่อข้อ", "เวลาต่อข้อวินาที"],
  points: ["คะแนน", "คะแนนต่อข้อ"],
};
LABELS.forEach((l, i) => { COLS["c" + i] = ["ตัวเลือก" + l, "ตัวเลือก" + "abcde"[i]]; });

export interface QuizImportChoice {
  id: string;
  text: string;
}

export interface ImportedQuizQuestionRow {
  row: number;
  text: string;
  choices: QuizImportChoice[];
  answer: string;
  time_limit_sec: number;
  points: number;
}

export interface QuizImportErrorRow {
  row: number | null;
  message: string;
}

export interface ParseQuizImportResult {
  ok: ImportedQuizQuestionRow[];
  errors: QuizImportErrorRow[];
}

export interface ParseQuizImportOptions {
  firstRow?: number;
  defaultTimeLimit?: number;
  defaultPoints?: number;
}

// "20", 20, "20 วินาที", "20s" -> 20; "" -> null; anything else -> NaN
function seconds(raw: unknown): number | null {
  const s = cell(raw);
  if (!s) return null;
  const m = /^(\d+)\s*(วินาที|วิ|s|sec)?$/i.exec(s);
  return m ? Number(m[1]) : NaN;
}

// rows: array of arrays, rows[0] = headers. firstRow: the sheet row number of rows[0] (default 1) so errors match Excel.
// Blank เวลา / คะแนน cells take defaultTimeLimit / defaultPoints (the quiz dialog's "ค่าเริ่มต้นทุกข้อ").
// Returns { ok: [{ row, text, choices: [{id: "a".."d", text}], answer, time_limit_sec, points }], errors: [{ row, message }] }.
// row is null for file-level errors.
export function parseQuizImportRows(
  rows: unknown,
  { firstRow = 1, defaultTimeLimit = 20, defaultPoints = POINTS_DEFAULT }: ParseQuizImportOptions = {}
): ParseQuizImportResult {
  const fail = (message: string, row: number | null = null): ParseQuizImportResult => ({ ok: [], errors: [{ row, message }] });
  if (!Array.isArray(rows) || !rows.length) return fail("ไม่พบข้อมูลในไฟล์");

  const headerRow = Array.isArray(rows[0]) ? rows[0] : [];
  const header = headerRow.map(key);
  const at: Record<string, number> = {};
  for (const [name, aliases] of Object.entries(COLS)) at[name] = header.findIndex((h) => aliases.includes(h));
  const missing = [["text", "โจทย์"], ["c0", "ตัวเลือก ก"], ["c1", "ตัวเลือก ข"], ["answer", "เฉลย"]].filter(([n]) => at[n] < 0);
  if (missing.length) return fail("ไม่พบคอลัมน์ " + missing.map(([, l]) => l).join(", ") + " ในแถวหัวตาราง ใช้ไฟล์ตัวอย่างเป็นต้นแบบ", firstRow);

  const body: Array<{ r: unknown[]; row: number }> = [];
  rows.slice(1).forEach((rawRow: unknown, i: number) => {
    const r = Array.isArray(rawRow) ? rawRow : [];
    if (r.some((c) => cell(c) !== "")) body.push({ r, row: firstRow + 1 + i });
  });
  if (!body.length) return fail("ไม่พบคำถามในไฟล์ (มีแต่แถวหัวตาราง)");
  if (body.length > MAX_QUIZ_IMPORT_ROWS) return fail(`ไฟล์มี ${body.length} แถว เกินที่นำเข้าได้ครั้งละ ${MAX_QUIZ_IMPORT_ROWS} แถว กรุณาแบ่งไฟล์`);

  const ok: ImportedQuizQuestionRow[] = [];
  const errors: QuizImportErrorRow[] = [];
  for (const { r, row } of body) {
    const get = (n: string): string => (at[n] < 0 ? "" : cell(r[at[n]]));
    const text = get("text");
    if (!text) { errors.push({ row, message: "ไม่มีโจทย์" }); continue; }
    if (get("c4")) { errors.push({ row, message: "ชุดควิซมีตัวเลือกได้สูงสุด 4 ข้อ (ก-ง) ลบตัวเลือก จ ออก" }); continue; }
    const present = QUIZ_LABELS.map((_, i) => ({ i, text: get("c" + i) })).filter((c) => c.text);
    if (present.length < 2) { errors.push({ row, message: "ต้องมีตัวเลือกอย่างน้อย 2 ข้อ" }); continue; }
    const rawAnswer = get("answer");
    const ai = answerIndex(rawAnswer);
    if (ai < 0 || ai > 3) { errors.push({ row, message: rawAnswer ? `เฉลย "${rawAnswer}" ไม่ถูกต้อง (ใช้ ก-ง, A-D หรือ 1-4)` : "ไม่มีเฉลย" }); continue; }
    if (!present.some((c) => c.i === ai)) { errors.push({ row, message: `เฉลยชี้ไปที่ตัวเลือก ${LABELS[ai]} ซึ่งว่างอยู่` }); continue; }

    const sec = seconds(get("time"));
    if (sec !== null && !TIME_LIMITS.includes(sec)) {
      errors.push({ row, message: `เวลา "${get("time")}" ไม่ถูกต้อง (ใช้ ${TIME_LIMITS.join(", ")} วินาที)` });
      continue;
    }
    const rawPoints = get("points");
    if (rawPoints && !isValidPoints(rawPoints)) {
      errors.push({ row, message: `คะแนน "${rawPoints}" ไม่ถูกต้อง (ใช้จำนวนเต็ม ${POINTS_MIN}-${POINTS_MAX})` });
      continue;
    }

    // blank choices close up, so ก, ค filled -> a, b; the answer follows its choice
    const choices = present.map((c, j) => ({ id: CHOICE_IDS[j], text: c.text, i: c.i }));
    ok.push({
      row,
      text,
      choices: choices.map(({ id, text }) => ({ id, text })),
      answer: choices.find((c) => c.i === ai)?.id ?? "",
      time_limit_sec: sec ?? defaultTimeLimit,
      points: rawPoints ? Number(rawPoints) : defaultPoints,
    });
  }
  return { ok, errors };
}
