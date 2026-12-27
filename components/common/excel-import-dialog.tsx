"use client"

import { useState, type ReactNode } from "react"
import { toast } from "sonner"
import { CheckIcon, DownloadIcon, Loader2Icon, UploadIcon } from "lucide-react"
import { FilePickButton } from "@/components/lesson/file-pick-button"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ImportPreview, type ImportPreviewRow } from "./question-import-preview"
import { loadXlsx } from "./xlsx"

export interface ExcelImportError {
  row: number | null
  message: string
}

export interface ExcelImportParseResult<T> {
  ok: T[]
  errors: ExcelImportError[]
}

export interface ExcelImportOutcome {
  imported: number
  failed: Array<{ row: number; message: string }>
}

export interface ExcelImportTemplate {
  headers: string[]
  examples: string[][]
  /** column widths in characters, one per header */
  widths: number[]
  sheetName: string
  fileName: string
}

interface ParsedImportFile<T> {
  name: string
  ok: T[]
  errors: ExcelImportError[]
}

interface ExcelImportDialogProps<T extends ImportPreviewRow> {
  title: string
  /** the column guide shown before a file is picked */
  help: ReactNode
  template: ExcelImportTemplate
  maxRows: number
  /** rows: the first sheet as arrays (rows[0] = headers); firstRow: the sheet row number of rows[0] */
  parse: (rows: unknown[], firstRow: number) => ExcelImportParseResult<T>
  /** right-hand column of each preview row */
  previewAsideLabel?: string
  previewAside?: (row: T) => ReactNode
  onClose: () => void
  onImport: (items: T[]) => Promise<ExcelImportOutcome>
}

const MAX_FILE_BYTES = 5 * 1024 * 1024
const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function downloadTemplate(t: ExcelImportTemplate) {
  const XLSX = await loadXlsx()
  const ws = XLSX.utils.aoa_to_sheet([t.headers, ...t.examples])
  ws["!cols"] = t.widths.map((wch) => ({ wch }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, t.sheetName)
  XLSX.writeFile(wb, t.fileName)
}

// Shared Excel import of multiple-choice questions (tutor bank, live quiz). The file is read in the browser, parsed by
// `parse`, previewed with a tick per row, and the ticked rows go to onImport(items) -> { imported, failed: [{ row, message }] }.
// The dialog stays open on partial failure and keeps the failed rows (ticked, with the reason) so the instructor can
// retry them. Mounted only while open.
export function ExcelImportDialog<T extends ImportPreviewRow>({
  title,
  help,
  template,
  maxRows,
  parse,
  previewAsideLabel,
  previewAside,
  onClose,
  onImport,
}: ExcelImportDialogProps<T>) {
  const [file, setFile] = useState<ParsedImportFile<T> | null>(null)
  const [picked, setPicked] = useState<Set<number>>(() => new Set())
  const [failed, setFailed] = useState<Record<number, string>>({}) // row -> message from the last import attempt
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)

  const close = () => {
    if (!busy) onClose()
  }

  const readFile = async (f: File) => {
    if (f.size > MAX_FILE_BYTES) {
      toast.error("ไฟล์ใหญ่เกิน 5 MB")
      return
    }
    setReading(true)
    try {
      const XLSX = await loadXlsx()
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" })
      const ws = wb.Sheets[wb.SheetNames[0]]
      if (!ws || !ws["!ref"]) throw new Error("ไม่พบข้อมูลในชีทแรกของไฟล์")
      const firstRow = XLSX.utils.decode_range(ws["!ref"]).s.r + 1
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" })
      const { ok, errors } = parse(rows, firstRow)
      setFile({ name: f.name, ok, errors })
      setPicked(new Set(ok.map((q) => q.row)))
      setFailed({})
    } catch (e: unknown) {
      toast.error("อ่านไฟล์ไม่สำเร็จ: " + errMessage(e))
    } finally {
      setReading(false)
    }
  }

  const toggle = (row: number) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(row)) n.delete(row)
      else n.add(row)
      return n
    })
  const allOn = Boolean(file && file.ok.length > 0 && file.ok.every((q) => picked.has(q.row)))
  const toggleAll = () => setPicked(allOn || !file ? new Set() : new Set(file.ok.map((q) => q.row)))

  const confirm = async () => {
    if (!file) return
    const items = file.ok.filter((q) => picked.has(q.row))
    setBusy(true)
    let res: ExcelImportOutcome
    try {
      res = await onImport(items)
    } catch (e: unknown) {
      res = { imported: 0, failed: items.map((q) => ({ row: q.row, message: errMessage(e) })) }
    }
    setBusy(false)
    if (!res.failed.length) return onClose()
    const bad = Object.fromEntries(res.failed.map((f) => [f.row, f.message]))
    // imported rows leave the list; failed ones stay ticked with their reason
    setFile((cur) => (cur ? { ...cur, ok: cur.ok.filter((q) => !picked.has(q.row) || bad[q.row]) } : null))
    setPicked(new Set(Object.keys(bad).map(Number)))
    setFailed(bad)
  }

  const count = file ? file.ok.filter((q) => picked.has(q.row)).length : 0

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 border-b border-border/80 bg-card px-6 py-4 pr-14 text-left">
          <div className="flex items-start gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
              <UploadIcon className="size-4.5" />
            </div>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-base font-semibold tracking-tight">{title}</DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
                ไฟล์ถูกอ่านในเบราว์เซอร์ของคุณ ไม่ได้อัปโหลดไปที่เซิร์ฟเวอร์ จนกว่าจะกดยืนยันนำเข้า
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="modal-scroll flex-1 space-y-5 overflow-y-auto bg-card px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border/80 bg-muted/25 p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <FilePickButton label="เลือกไฟล์ Excel" accept=".xlsx,.xls" variant="outline" disabled={busy || reading} icon={<UploadIcon />} onFile={readFile}>
                {reading ? "กำลังอ่านไฟล์…" : file ? "เลือกไฟล์อื่น" : "เลือกไฟล์ Excel"}
              </FilePickButton>
              {file && <span className="rounded-md border border-border/80 bg-card px-2.5 py-1 font-mono text-xs text-foreground [overflow-wrap:anywhere]">{file.name}</span>}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => downloadTemplate(template).catch((e: unknown) => toast.error("สร้างไฟล์ตัวอย่างไม่สำเร็จ: " + errMessage(e)))}
            >
              <DownloadIcon />
              ดาวน์โหลดไฟล์ตัวอย่าง
            </Button>
          </div>

          {!file && <div className="grid gap-1.5 rounded-xl border border-border/80 bg-muted/20 p-4 text-sm text-muted-foreground">{help}</div>}

          {file && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
                <span>
                  อ่านได้ <b className="text-success">{file.ok.length}</b> ข้อ
                </span>
                {file.errors.length > 0 && (
                  <span>
                    · มีปัญหา <b className="text-destructive">{file.errors.length}</b> แถว (ไม่ถูกนำเข้า)
                  </span>
                )}
              </div>

              {file.errors.length > 0 && (
                <div className="rounded-xl border border-destructive/25 bg-destructive/10 p-3.5 text-sm text-destructive" role="alert">
                  <div className="mb-1 font-semibold">แถวที่นำเข้าไม่ได้ แก้ในไฟล์แล้วเลือกไฟล์ใหม่</div>
                  <ul className="max-h-32 list-disc overflow-auto pl-5">
                    {file.errors.map((e, i) => (
                      <li key={i}>
                        {e.row ? `แถว ${e.row}: ` : ""}
                        {e.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {file.ok.length > 0 && (
                <ImportPreview
                  rows={file.ok}
                  picked={picked}
                  failed={failed}
                  busy={busy}
                  onToggle={toggle}
                  onToggleAll={toggleAll}
                  asideLabel={previewAsideLabel}
                  aside={previewAside}
                />
              )}
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border/80 bg-muted/35 px-6 py-3.5 sm:justify-between">
          <span className="text-xs text-muted-foreground tabular-nums">
            {file ? (
              <>
                เลือกนำเข้า <strong className="text-foreground">{count}</strong> ข้อ
              </>
            ) : (
              `รองรับไฟล์ .xlsx และ .xls (สูงสุด ${maxRows} ข้อ)`
            )}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={close} disabled={busy}>
              ยกเลิก
            </Button>
            {file && (
              <Button onClick={confirm} disabled={busy || count === 0}>
                {busy ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}
                {busy ? "กำลังนำเข้า…" : `นำเข้า ${count} ข้อ`}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
