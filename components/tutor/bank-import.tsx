"use client"

import { ToneBadge } from "@/components/common/status-badge"
import { ExcelImportDialog, type ExcelImportOutcome } from "@/components/common/excel-import-dialog"
import {
  parseImportRows,
  TEMPLATE_HEADERS,
  TEMPLATE_EXAMPLES,
  MAX_IMPORT_ROWS,
  type ImportedQuestionRow,
} from "@/lib/tutor-import"

interface ImportTopic {
  name?: string | null
}

interface BankImportProps {
  topics: readonly ImportTopic[]
  onClose: () => void
  onImport: (items: ImportedQuestionRow[]) => Promise<ExcelImportOutcome>
}

const TEMPLATE = {
  headers: TEMPLATE_HEADERS,
  examples: TEMPLATE_EXAMPLES,
  widths: [40, 18, 18, 18, 18, 18, 8, 32, 20],
  sheetName: "ข้อสอบ",
  fileName: "ตัวอย่างนำเข้าข้อสอบ.xlsx",
}

// Tutor question bank import: onImport(items) -> { imported, failed: [{ row, message }] }. Mounted only while open.
export function BankImport({ topics, onClose, onImport }: BankImportProps) {
  return (
    <ExcelImportDialog
      title="นำเข้าข้อสอบจาก Excel"
      template={TEMPLATE}
      maxRows={MAX_IMPORT_ROWS}
      parse={(rows, firstRow) => parseImportRows(rows, { firstRow, existingTopics: topics })}
      previewAsideLabel="หัวข้อ"
      previewAside={(q) => (q.topicName ? <ToneBadge tone="primary">{q.topicName}</ToneBadge> : <ToneBadge tone="muted">ไม่มีหัวข้อ</ToneBadge>)}
      onClose={onClose}
      onImport={onImport}
      help={
        <>
          <div className="font-medium text-foreground">รูปแบบคอลัมน์ในไฟล์ Excel</div>
          <div>แถวแรกเป็นหัวตาราง 1 แถวต่อ 1 ข้อ (ชีทแรก ไม่เกิน {MAX_IMPORT_ROWS} ข้อต่อไฟล์)</div>
          <div>
            <b className="text-foreground">จำเป็น:</b> โจทย์ · ตัวเลือก ก · ตัวเลือก ข · เฉลย
          </div>
          <div>
            <b className="text-foreground">ไม่บังคับ:</b> ตัวเลือก ค, ง, จ · คำอธิบาย · หัวข้อ
          </div>
          <div>เฉลยใส่ ก ข ค ง จ (หรือ A-E, 1-5) และต้องชี้ไปที่ตัวเลือกที่ไม่ว่าง</div>
        </>
      }
    />
  )
}
