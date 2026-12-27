"use client"

import { ToneBadge } from "@/components/common/status-badge"
import { ExcelImportDialog, type ExcelImportOutcome } from "@/components/common/excel-import-dialog"
import { POINTS_MAX, POINTS_MIN, TIME_LIMITS } from "@/lib/live"
import {
  parseQuizImportRows,
  QUIZ_TEMPLATE_HEADERS,
  QUIZ_TEMPLATE_EXAMPLES,
  MAX_QUIZ_IMPORT_ROWS,
  type ImportedQuizQuestionRow,
} from "@/lib/live-quiz-import"

interface QuizImportProps {
  /** blank เวลา / คะแนน cells take these (the quiz dialog's defaults) */
  defaultTimeLimit: number
  defaultPoints: number
  onClose: () => void
  onImport: (items: ImportedQuizQuestionRow[]) => Promise<ExcelImportOutcome>
}

const TEMPLATE = {
  headers: QUIZ_TEMPLATE_HEADERS,
  examples: QUIZ_TEMPLATE_EXAMPLES,
  widths: [40, 18, 18, 18, 18, 8, 14, 8],
  sheetName: "ควิซ",
  fileName: "ตัวอย่างนำเข้าควิซ.xlsx",
}

// Live quiz (ชุดควิซ) import, same layout as the tutor bank import. Mounted only while open.
export function QuizImport({ defaultTimeLimit, defaultPoints, onClose, onImport }: QuizImportProps) {
  return (
    <ExcelImportDialog
      title="นำเข้าคำถามควิซจาก Excel"
      template={TEMPLATE}
      maxRows={MAX_QUIZ_IMPORT_ROWS}
      parse={(rows, firstRow) => parseQuizImportRows(rows, { firstRow, defaultTimeLimit, defaultPoints })}
      previewAsideLabel="เวลา / คะแนน"
      previewAside={(q) => (
        <ToneBadge tone="muted">
          {q.time_limit_sec} วิ · {q.points} คะแนน
        </ToneBadge>
      )}
      onClose={onClose}
      onImport={onImport}
      help={
        <>
          <div className="font-medium text-foreground">รูปแบบคอลัมน์ในไฟล์ Excel (แบบเดียวกับข้อสอบติว)</div>
          <div>แถวแรกเป็นหัวตาราง 1 แถวต่อ 1 ข้อ (ชีทแรก ไม่เกิน {MAX_QUIZ_IMPORT_ROWS} ข้อต่อไฟล์)</div>
          <div>
            <b className="text-foreground">จำเป็น:</b> โจทย์ · ตัวเลือก ก · ตัวเลือก ข · เฉลย
          </div>
          <div>
            <b className="text-foreground">ไม่บังคับ:</b> ตัวเลือก ค, ง · เวลา (วินาที) · คะแนน
          </div>
          <div>เฉลยใส่ ก ข ค ง (หรือ A-D, 1-4) และต้องชี้ไปที่ตัวเลือกที่ไม่ว่าง ควิซมีได้สูงสุด 4 ตัวเลือก</div>
          <div>
            เวลาใส่ {TIME_LIMITS.join(", ")} วินาที คะแนนใส่จำนวนเต็ม {POINTS_MIN}-{POINTS_MAX} ช่องที่เว้นว่างใช้ค่าเริ่มต้นของชุดควิซ ({defaultTimeLimit} วินาที, {defaultPoints} คะแนน)
          </div>
          <div>ไฟล์ข้อสอบติวใช้ได้เลย ถ้ามีไม่เกิน 4 ตัวเลือก (คอลัมน์คำอธิบายและหัวข้อจะไม่ถูกใช้)</div>
        </>
      }
    />
  )
}
