import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseQuizImportRows,
  QUIZ_TEMPLATE_HEADERS,
  QUIZ_TEMPLATE_EXAMPLES,
  MAX_QUIZ_IMPORT_ROWS,
} from "../lib/live-quiz-import.ts";
import { TEMPLATE_HEADERS } from "../lib/tutor-import.ts";
import { validateQuiz } from "../lib/live.ts";

const H = QUIZ_TEMPLATE_HEADERS;
const rows = (...body) => [H, ...body];
// [โจทย์, ก, ข, ค, ง, เฉลย, เวลา, คะแนน]
const r = (text, c, answer, time = "", points = "") => [text, c[0] ?? "", c[1] ?? "", c[2] ?? "", c[3] ?? "", answer, time, points];

test("template examples parse cleanly and pass validateQuiz", () => {
  const { ok, errors } = parseQuizImportRows(rows(...QUIZ_TEMPLATE_EXAMPLES));
  assert.deepEqual(errors, []);
  assert.equal(ok.length, 2);
  assert.equal(validateQuiz(ok).ok, true);
});

test("valid row: trimmed, choice ids a-d, answer mapped, excel row numbers, time and points read", () => {
  const { ok, errors } = parseQuizImportRows(rows(r("  Q1 ", [" x ", "y", "z"], "ค", "30", 25)), { firstRow: 3 });
  assert.deepEqual(errors, []);
  const q = ok[0];
  assert.equal(q.row, 4);
  assert.equal(q.text, "Q1");
  assert.deepEqual(q.choices, [{ id: "a", text: "x" }, { id: "b", text: "y" }, { id: "c", text: "z" }]);
  assert.equal(q.answer, "c");
  assert.equal(q.time_limit_sec, 30);
  assert.equal(q.points, 25);
});

test("blank time / points take the dialog defaults", () => {
  const { ok } = parseQuizImportRows(rows(r("Q", ["a", "b"], "ก")), { defaultTimeLimit: 60, defaultPoints: 5 });
  assert.equal(ok[0].time_limit_sec, 60);
  assert.equal(ok[0].points, 5);
});

test("time accepts a unit suffix", () => {
  const { ok, errors } = parseQuizImportRows(rows(r("Q", ["a", "b"], "ก", "90 วินาที")));
  assert.deepEqual(errors, []);
  assert.equal(ok[0].time_limit_sec, 90);
});

test("blank choices close up and the answer follows its choice", () => {
  const { ok } = parseQuizImportRows(rows(r("Q", ["a", "", "c"], "ค")));
  assert.deepEqual(ok[0].choices, [{ id: "a", text: "a" }, { id: "b", text: "c" }]);
  assert.equal(ok[0].answer, "b");
});

test("answers: Thai letters, A-D, 1-4", () => {
  for (const [raw, id] of [["ข", "b"], ["B", "b"], ["d", "d"], ["4", "d"], [3, "c"]]) {
    const { ok, errors } = parseQuizImportRows(rows(r("Q", ["w", "x", "y", "z"], raw)));
    assert.deepEqual(errors, [], String(raw));
    assert.equal(ok[0].answer, id, String(raw));
  }
});

test("row errors", () => {
  const cases = [
    [r("", ["a", "b"], "ก"), /ไม่มีโจทย์/],
    [r("Q", ["a", "  "], "ก"), /อย่างน้อย 2/],
    [r("Q", ["a", "b"], ""), /ไม่มีเฉลย/],
    [r("Q", ["a", "b"], "จ"), /ก-ง/],
    [r("Q", ["a", "b"], "5"), /ก-ง/],
    [r("Q", ["a", "b"], "ค"), /ว่างอยู่/],
    [r("Q", ["a", "b"], "ก", "15"), /เวลา/],
    [r("Q", ["a", "b"], "ก", "abc"), /เวลา/],
    [r("Q", ["a", "b"], "ก", "", "0"), /คะแนน/],
    [r("Q", ["a", "b"], "ก", "", "51"), /คะแนน/],
    [r("Q", ["a", "b"], "ก", "", "2.5"), /คะแนน/],
  ];
  for (const [row, re] of cases) {
    const { ok, errors } = parseQuizImportRows(rows(row));
    assert.equal(ok.length, 0, String(re));
    assert.equal(errors[0].row, 2);
    assert.match(errors[0].message, re);
  }
});

test("a tutor bank file imports when it has at most 4 choices; a 5th choice is a row error", () => {
  // [โจทย์, ก, ข, ค, ง, จ, เฉลย, คำอธิบาย, หัวข้อ]
  const { ok, errors } = parseQuizImportRows([
    TEMPLATE_HEADERS,
    ["Q1", "a", "b", "", "", "", "ข", "why", "topic"],
    ["Q2", "a", "b", "c", "d", "e", "ก", "", ""],
  ]);
  assert.equal(ok.length, 1);
  assert.equal(ok[0].answer, "b");
  assert.equal(ok[0].time_limit_sec, 20);
  assert.deepEqual(errors.map((e) => e.row), [3]);
  assert.match(errors[0].message, /สูงสุด 4/);
});

test("file-level errors", () => {
  assert.match(parseQuizImportRows([]).errors[0].message, /ไม่พบข้อมูล/);
  assert.match(parseQuizImportRows([["x", "y"]]).errors[0].message, /ไม่พบคอลัมน์ โจทย์, ตัวเลือก ก, ตัวเลือก ข, เฉลย/);
  assert.match(parseQuizImportRows([H, ["", ""]]).errors[0].message, /มีแต่แถวหัวตาราง/);
  const many = Array.from({ length: MAX_QUIZ_IMPORT_ROWS + 1 }, (_, i) => r("Q" + i, ["a", "b"], "ก"));
  assert.match(parseQuizImportRows(rows(...many)).errors[0].message, /เกินที่นำเข้าได้/);
});

test("header match ignores spacing and brackets; blank rows are skipped but keep row numbers", () => {
  const { ok, errors } = parseQuizImportRows([
    ["คำถาม", "ตัวเลือก(ก)", "ตัวเลือก  ข", "คำตอบ", "เวลาต่อข้อ"],
    ["", "", "", "", ""],
    ["Q", "a", "b", "ข", 10],
  ]);
  assert.deepEqual(errors, []);
  assert.equal(ok[0].row, 3);
  assert.equal(ok[0].time_limit_sec, 10);
});
