"use client"

import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react"
import * as XLSX from "xlsx"
import { AlertTriangle, BarChart3, CalendarDays, ChevronDown, ChevronUp, FileSpreadsheet, TrendingDown, TrendingUp, X } from "lucide-react"
import type { CustomerBalance, CustomerBalanceUpdate } from "./customer-balances"

type AnalysisTool = "statement" | "balances"
type StatementColumns = { date: number; description: number; debit: number; credit: number }
type StatementMovement = { date: string; description: string; debit: number; credit: number }
type BalanceInterval = { fileName: string; importedAt: string; oldBalance: number; newBalance: number; difference: number }
type BalanceUpdateSummary = {
  id: string
  fileName: string
  importedAt: string
  changedCount: number
  increasedCount: number
  decreasedCount: number
  totalIncrease: number
  totalDecrease: number
}
type BalanceMovement = {
  customerNumber: string
  name: string
  netChange: number
  totalIncrease: number
  totalDecrease: number
  currentBalance: number
  currentBalanceDirection: CustomerBalance["balanceDirection"] | null
  intervals: BalanceInterval[]
}
type BalanceDetail = "updates" | "increases" | "decreases" | "currentDebtors"

const todayInput = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

function defaultFromDate() {
  const date = new Date()
  date.setDate(date.getDate() - 29)
  return todayInput(date)
}

function dateTimestamp(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return Date.UTC(year, month - 1, day)
}

function parseDate(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return todayInput(value)
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value)
    if (parsed && parsed.y > 0 && parsed.m > 0 && parsed.d > 0) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`
    }
    return null
  }
  const text = String(value ?? "").trim()
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`
  const local = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
  if (local) return `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`
  return null
}

function parseAmount(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0
  const raw = String(value ?? "").trim()
  if (!raw) return 0
  const negativeParentheses = /^\(.*\)$/.test(raw)
  const normalized = raw
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٬,]/g, "")
    .replace(/[٫]/g, ".")
    .replace(/[^\d.-]/g, "")
  const amount = Number(normalized)
  if (!Number.isFinite(amount)) return 0
  return negativeParentheses ? -Math.abs(amount) : amount
}

function formatAmount(value: number) {
  return `${new Intl.NumberFormat("ar", { maximumFractionDigits: 2 }).format(value)} ₪`
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-")
  return `${day}/${month}/${year}`
}

function signedBalance(balance: number | null, direction: CustomerBalance["balanceDirection"] | null) {
  if (balance === null || direction === null) return null
  return direction === "payable" ? -Math.abs(balance) : Math.abs(balance)
}

function MetricCard({
  label, value, detail, tone, onClick, active = false,
}: {
  label: string
  value: string
  detail: string
  tone: string
  onClick?: () => void
  active?: boolean
}) {
  const content = <>
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={`mt-2 text-xl font-extrabold tabular-nums ${tone}`}>{value}</p>
      <p className="mt-1 text-[11px] leading-5 text-slate-500">{detail}</p>
    </>
  return onClick
    ? <button type="button" onClick={onClick} aria-expanded={active} className={`w-full rounded-2xl border bg-white p-4 text-right shadow-sm transition hover:border-cyan-300 hover:shadow-md ${active ? "border-cyan-500 ring-2 ring-cyan-100" : "border-slate-200"}`}>{content}</button>
    : <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">{content}</div>
}

function BalanceIntervalsTable({ intervals }: { intervals: BalanceInterval[] }) {
  if (!intervals.length) return <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">لا توجد تغيّرات محفوظة لهذا الزبون ضمن الفترة المحددة.</p>
  return (
    <div className="overflow-x-auto rounded-xl border border-indigo-100 bg-white">
      <table className="w-full min-w-[680px] text-right text-[11px]">
        <thead className="bg-indigo-50 text-indigo-950"><tr><th className="p-2.5">الكشف / تاريخه</th><th className="p-2.5">الرصيد السابق</th><th className="p-2.5">الرصيد الجديد</th><th className="p-2.5">الفرق بين الكشفين</th><th className="p-2.5">الدلالة</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {intervals.map((interval, index) => {
            const date = parseDate(interval.importedAt)
            return <tr key={`${interval.importedAt}-${index}`}>
              <td className="p-2.5"><span className="font-semibold">{interval.fileName}</span><span className="mr-2 text-slate-500">{date ? formatDate(date) : interval.importedAt}</span></td>
              <td className="p-2.5 tabular-nums">{formatAmount(interval.oldBalance)}</td>
              <td className="p-2.5 tabular-nums">{formatAmount(interval.newBalance)}</td>
              <td className={`p-2.5 font-bold tabular-nums ${interval.difference > 0 ? "text-rose-700" : interval.difference < 0 ? "text-emerald-700" : "text-slate-600"}`}>{interval.difference > 0 ? "+" : ""}{formatAmount(interval.difference)}</td>
              <td className="p-2.5">{interval.difference > 0 ? "زيادة صافي الدين (قد تشمل مسحوبات)" : interval.difference < 0 ? "انخفاض صافي الدين (قد يشمل سدادًا أو تسوية)" : "لم يتغير صافي الرصيد"}</td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
  )
}

function DateRangeFields({
  fromDate,
  toDate,
  onFromDateChange,
  onToDateChange,
}: {
  fromDate: string
  toDate: string
  onFromDateChange: (value: string) => void
  onToDateChange: (value: string) => void
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1.5 text-xs font-semibold text-slate-700">
        <span>من تاريخ</span>
        <input type="date" value={fromDate} onChange={event => onFromDateChange(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal" />
      </label>
      <label className="space-y-1.5 text-xs font-semibold text-slate-700">
        <span>إلى تاريخ</span>
        <input type="date" value={toDate} onChange={event => onToDateChange(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal" />
      </label>
    </div>
  )
}

function ColumnSelect({
  label,
  value,
  headers,
  onChange,
  optional = false,
}: {
  label: string
  value: number
  headers: string[]
  onChange: (value: number) => void
  optional?: boolean
}) {
  return (
    <label className="space-y-1.5 text-xs font-semibold text-slate-700">
      <span>{label}</span>
      <select value={value} onChange={event => onChange(Number(event.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal">
        {optional && <option value={-1}>بدون تحديد</option>}
        {!optional && <option value={-1}>اختر العمود</option>}
        {headers.map((header, index) => <option key={`${index}-${header}`} value={index}>{header}</option>)}
      </select>
    </label>
  )
}

export function CustomerDebtAnalysis({
  initialTool,
  records,
  balanceUpdates,
  onClose,
}: {
  initialTool: AnalysisTool
  records: CustomerBalance[]
  balanceUpdates: CustomerBalanceUpdate[]
  onClose: () => void
}) {
  const [activeTool, setActiveTool] = useState<AnalysisTool>(initialTool)
  const [fromDate, setFromDate] = useState(defaultFromDate)
  const [toDate, setToDate] = useState(() => todayInput())
  const [fileName, setFileName] = useState("")
  const [headers, setHeaders] = useState<string[]>([])
  const [statementRows, setStatementRows] = useState<unknown[][]>([])
  const [columns, setColumns] = useState<StatementColumns>({ date: -1, description: -1, debit: -1, credit: -1 })
  const [customerNumber, setCustomerNumber] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [currentDebtText, setCurrentDebtText] = useState("")
  const [planMonths, setPlanMonths] = useState(6)
  const [expandedCustomerNumber, setExpandedCustomerNumber] = useState<string | null>(null)
  const [expandedUpdateId, setExpandedUpdateId] = useState<string | null>(null)
  const [balanceDetail, setBalanceDetail] = useState<BalanceDetail | null>(null)
  const [fileError, setFileError] = useState("")
  const [readingFile, setReadingFile] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => setActiveTool(initialTool), [initialTool])

  const selectedCustomer = records.find(record => record.customerNumber === customerNumber)
  useEffect(() => {
    if (!customerNumber) {
      setCustomerName("")
      setCurrentDebtText("")
      return
    }
    if (!selectedCustomer) return
    setCustomerName(selectedCustomer.name)
    setCurrentDebtText(String(selectedCustomer.balanceDirection === "receivable" ? selectedCustomer.balance : 0))
  }, [customerNumber, selectedCustomer])

  const readStatementFile = async (file: File) => {
    setReadingFile(true)
    setFileError("")
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true })
      const firstSheetName = workbook.SheetNames[0]
      if (!firstSheetName) throw new Error("الملف لا يحتوي على ورقة بيانات.")
      const worksheet = workbook.Sheets[firstSheetName]
      if (!worksheet) throw new Error("تعذر قراءة ورقة البيانات الأولى.")
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, raw: true, defval: "" })
      const headerScore = (row: unknown[]) => {
        const text = row.map(value => String(value ?? "").toLowerCase()).join(" ")
        return Number(/تاريخ|date/.test(text))
          + Number(/مدين|debit|مسحوب|فاتورة|عليه/.test(text))
          + Number(/دائن|credit|مدفوع|سداد|قبض/.test(text))
      }
      const detectedRow = matrix.slice(0, 40).findIndex(row => row.filter(value => String(value ?? "").trim()).length >= 2 && headerScore(row) >= 2)
      const headerRowIndex = detectedRow >= 0
        ? detectedRow
        : matrix.findIndex(row => row.some(value => String(value ?? "").trim()))
      if (headerRowIndex < 0) throw new Error("لم أجد صف عناوين في الملف.")
      const nextHeaders = (matrix[headerRowIndex] ?? []).map((value, index) => String(value ?? "").trim() || `عمود ${index + 1}`)
      const nextRows = matrix.slice(headerRowIndex + 1).filter(row => row.some(value => value !== "" && value !== null && value !== undefined))
      if (!nextRows.length) throw new Error("لا توجد حركات بعد صف العناوين.")
      const findColumn = (pattern: RegExp) => nextHeaders.findIndex(header => pattern.test(header.toLowerCase()))
      setHeaders(nextHeaders)
      setStatementRows(nextRows)
      setColumns({
        date: findColumn(/تاريخ|date/),
        description: findColumn(/بيان|وصف|شرح|تفاصيل|description|الحركة/),
        debit: findColumn(/مدين|debit|مسحوب|فاتورة|عليه/),
        credit: findColumn(/دائن|credit|مدفوع|سداد|قبض/),
      })
      setFileName(file.name)
    } catch (cause) {
      setHeaders([])
      setStatementRows([])
      setFileName("")
      setFileError(cause instanceof Error ? `تعذر قراءة كشف الحساب: ${cause.message}` : "تعذر قراءة كشف الحساب.")
    } finally {
      setReadingFile(false)
    }
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) void readStatementFile(file)
  }

  const validDateRange = !!fromDate && !!toDate && fromDate <= toDate
  const statementMovements = useMemo<StatementMovement[]>(() => {
    if (!validDateRange || columns.date < 0 || columns.debit < 0 || columns.credit < 0) return []
    return statementRows.flatMap(row => {
      const date = parseDate(row[columns.date])
      if (!date || date < fromDate || date > toDate) return []
      const debit = Math.abs(parseAmount(row[columns.debit]))
      const credit = Math.abs(parseAmount(row[columns.credit]))
      if (!debit && !credit) return []
      return [{
        date,
        description: columns.description >= 0 ? String(row[columns.description] ?? "").trim() : "",
        debit,
        credit,
      }]
    }).sort((a, b) => a.date.localeCompare(b.date))
  }, [columns, fromDate, statementRows, toDate, validDateRange])

  const statementTotals = useMemo(() => {
    const debits = statementMovements.reduce((total, movement) => total + movement.debit, 0)
    const credits = statementMovements.reduce((total, movement) => total + movement.credit, 0)
    const paymentDates = [...new Set(statementMovements.filter(movement => movement.credit > 0).map(movement => movement.date))]
      .map(dateTimestamp)
      .sort((a, b) => a - b)
    const averageGap = paymentDates.length > 1
      ? (paymentDates[paymentDates.length - 1] - paymentDates[0]) / (paymentDates.length - 1) / 86_400_000
      : null
    const periodDays = validDateRange
      ? Math.max(1, (dateTimestamp(toDate) - dateTimestamp(fromDate)) / 86_400_000 + 1)
      : 0
    return {
      debits,
      credits,
      net: debits - credits,
      coverage: debits > 0 ? credits / debits * 100 : null,
      monthlyPaidAverage: periodDays ? credits * 30 / periodDays : 0,
      averagePayment: statementMovements.filter(movement => movement.credit > 0).length
        ? credits / statementMovements.filter(movement => movement.credit > 0).length
        : 0,
      paymentDays: paymentDates.length,
      averageGap,
      periodDays,
    }
  }, [fromDate, statementMovements, toDate, validDateRange])

  const currentDebt = currentDebtText.trim() ? Math.max(0, parseAmount(currentDebtText)) : null
  const monthlyPlan = currentDebt === null ? null : currentDebt / planMonths
  const weeklyPlan = monthlyPlan === null ? null : monthlyPlan * 12 / 52
  const paymentCoverageLabel = statementTotals.coverage === null
    ? "لا توجد حركات مدين للمقارنة"
    : statementTotals.coverage < 50
      ? "الدفعات تغطي أقل من نصف الحركات المدينة"
      : statementTotals.coverage < 100
        ? "الدفعات لم تغطِّ كامل الحركات المدينة"
        : "الدفعات غطّت الحركات المدينة أو تجاوزتها"

  const balanceStudy = useMemo(() => {
    const grouped = new Map<string, BalanceMovement>()
    const updatesInRange = balanceUpdates.filter(update => {
      const date = parseDate(update.importedAt)
      return !!date && validDateRange && date >= fromDate && date <= toDate
    })
    for (const update of updatesInRange) {
      for (const change of update.changes) {
        if (change.status !== "changed" || change.difference === null) continue
        const interval: BalanceInterval = {
          fileName: update.fileName,
          importedAt: update.importedAt,
          oldBalance: signedBalance(change.oldBalance, change.oldDirection) ?? 0,
          newBalance: signedBalance(change.newBalance, change.newDirection) ?? 0,
          difference: change.difference,
        }
        const existing = grouped.get(change.customerNumber)
        if (existing) {
          existing.netChange += change.difference
          existing.totalIncrease += Math.max(0, change.difference)
          existing.totalDecrease += Math.max(0, -change.difference)
          existing.intervals.push(interval)
          if (change.name) existing.name = change.name
        } else {
          grouped.set(change.customerNumber, {
            customerNumber: change.customerNumber,
            name: change.name,
            netChange: change.difference,
            totalIncrease: Math.max(0, change.difference),
            totalDecrease: Math.max(0, -change.difference),
            currentBalance: 0,
            currentBalanceDirection: null,
            intervals: [interval],
          })
        }
      }
    }
    const currentByNumber = new Map(records.map(record => [record.customerNumber, record]))
    const rows = [...grouped.values()].map(item => {
      const current = currentByNumber.get(item.customerNumber)
      return {
        ...item,
        currentBalance: signedBalance(current?.balance ?? null, current?.balanceDirection ?? null) ?? 0,
        currentBalanceDirection: current?.balanceDirection ?? null,
        intervals: item.intervals.sort((a, b) => a.importedAt.localeCompare(b.importedAt)),
        name: current?.name || item.name,
      }
    }).sort((a, b) => b.netChange - a.netChange)
    const currentDebtors = records
      .filter(record => record.balanceDirection === "receivable" && record.balance > 0)
      .slice()
      .sort((a, b) => b.balance - a.balance)
    const lowestCurrentDebtors = currentDebtors
      .slice()
      .sort((a, b) => a.balance - b.balance)
    const updateSummaries: BalanceUpdateSummary[] = updatesInRange.map(update => {
      const changes = update.changes.filter(change => change.status === "changed" && change.difference !== null)
      const increases = changes.reduce((total, change) => total + Math.max(0, change.difference ?? 0), 0)
      const decreases = changes.reduce((total, change) => total + Math.max(0, -(change.difference ?? 0)), 0)
      return {
        id: update.id,
        fileName: update.fileName,
        importedAt: update.importedAt,
        changedCount: changes.length,
        increasedCount: changes.filter(change => (change.difference ?? 0) > 0).length,
        decreasedCount: changes.filter(change => (change.difference ?? 0) < 0).length,
        totalIncrease: increases,
        totalDecrease: decreases,
      }
    }).sort((a, b) => a.importedAt.localeCompare(b.importedAt))
    return {
      rows,
      updates: updateSummaries,
      updatesCount: updatesInRange.length,
      increasedCount: rows.filter(row => row.totalIncrease > 0).length,
      decreasedCount: rows.filter(row => row.totalDecrease > 0).length,
      totalIncrease: rows.reduce((total, row) => total + row.totalIncrease, 0),
      totalDecrease: rows.reduce((total, row) => total + row.totalDecrease, 0),
      currentDebtorCount: records.filter(record => record.balanceDirection === "receivable" && record.balance > 0).length,
      currentDebtors: currentDebtors.slice(0, 10),
      highestCurrentDebtors100: currentDebtors.slice(0, 100),
      lowestCurrentDebtors: lowestCurrentDebtors.slice(0, 10),
      highestIncreases100: rows.filter(row => row.totalIncrease > 0).sort((a, b) => b.totalIncrease - a.totalIncrease).slice(0, 100),
      highestDecreases100: rows.filter(row => row.totalDecrease > 0).sort((a, b) => b.totalDecrease - a.totalDecrease).slice(0, 100),
    }
  }, [balanceUpdates, fromDate, records, toDate, validDateRange])
  const balanceMovementByNumber = useMemo(
    () => new Map(balanceStudy.rows.map(row => [row.customerNumber, row])),
    [balanceStudy.rows],
  )

  const closeOnBackdrop = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose()
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="customer-debt-analysis-title" className="fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 sm:p-6" onMouseDown={closeOnBackdrop}>
      <section className="my-auto flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 bg-slate-50 p-5 sm:p-6">
          <div>
            <p className="text-xs font-bold text-cyan-700">دراسة حركة وأرصدة الزبائن</p>
            <h2 id="customer-debt-analysis-title" className="mt-1 text-xl font-extrabold text-slate-900">تحليل المديونية والسداد</h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">اختر أداة الدراسة، وحدد فترة التحليل المناسبة.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق الدراسة" className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </header>

        <div className="border-b border-slate-100 px-5 pt-4 sm:px-6">
          <div role="tablist" aria-label="أدوات دراسة الزبائن" className="flex flex-wrap gap-2">
            <button type="button" role="tab" aria-selected={activeTool === "statement"} onClick={() => setActiveTool("statement")} className={`rounded-t-xl border px-4 py-2.5 text-xs font-bold transition ${activeTool === "statement" ? "border-cyan-300 bg-cyan-50 text-cyan-900" : "border-transparent text-slate-500 hover:bg-slate-50"}`}>
              دراسة كشف حساب زبون
            </button>
            <button type="button" role="tab" aria-selected={activeTool === "balances"} onClick={() => setActiveTool("balances")} className={`rounded-t-xl border px-4 py-2.5 text-xs font-bold transition ${activeTool === "balances" ? "border-cyan-300 bg-cyan-50 text-cyan-900" : "border-transparent text-slate-500 hover:bg-slate-50"}`}>
              دراسة أرصدة الزبائن
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
          {activeTool === "statement" ? (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
                <div className="flex items-start gap-3">
                  <span className="rounded-xl bg-blue-600 p-2 text-white"><FileSpreadsheet className="h-5 w-5" /></span>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">كشف حركة مفصل لزبون واحد</h3>
                    <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-600">ارفع Excel أو CSV، ثم اربط أعمدة التاريخ والمدين والدائن. المدين يُحسب كحركة تزيد المبلغ المستحق، والدائن كدفعة تخفضه.</p>
                  </div>
                </div>
                <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.xlsm,.csv" className="hidden" onChange={handleFileChange} />
                <button type="button" disabled={readingFile} onClick={() => fileInputRef.current?.click()} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-700 disabled:opacity-50">
                  <FileSpreadsheet className="h-4 w-4" />{readingFile ? "جارٍ قراءة الكشف..." : fileName || "اختيار كشف الحساب"}
                </button>
              </div>

              {fileError && <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800"><AlertTriangle className="h-4 w-4 shrink-0" />{fileError}</p>}

              {headers.length > 0 && <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <ColumnSelect label="عمود التاريخ" value={columns.date} headers={headers} onChange={date => setColumns(current => ({ ...current, date }))} />
                  <ColumnSelect label="عمود المدين / المسحوبات" value={columns.debit} headers={headers} onChange={debit => setColumns(current => ({ ...current, debit }))} />
                  <ColumnSelect label="عمود الدائن / الدفعات" value={columns.credit} headers={headers} onChange={credit => setColumns(current => ({ ...current, credit }))} />
                  <ColumnSelect label="عمود البيان" value={columns.description} headers={headers} optional onChange={description => setColumns(current => ({ ...current, description }))} />
                </div>
                {(columns.date < 0 || columns.debit < 0 || columns.credit < 0) && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">حدد أعمدة التاريخ والمدين والدائن لبدء التحليل. تحقق من ترتيب الأعمدة قبل اعتماد النتائج.</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs font-semibold text-slate-700">
                    <span>الزبون من سجل الأرصدة (اختياري)</span>
                    <select value={customerNumber} onChange={event => setCustomerNumber(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal">
                      <option value="">زبون غير موجود في السجل / أدخل الاسم يدويًا</option>
                      {records.map(record => <option key={record.customerNumber} value={record.customerNumber}>{record.name} · {record.customerNumber}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-700">
                    <span>اسم الزبون</span>
                    <input value={customerName} onChange={event => setCustomerName(event.target.value)} placeholder="اسم الزبون في الكشف" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal" />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <DateRangeFields fromDate={fromDate} toDate={toDate} onFromDateChange={setFromDate} onToDateChange={setToDate} />
                  <label className="space-y-1.5 text-xs font-semibold text-slate-700">
                    <span>الرصيد المستحق حاليًا</span>
                    <input type="number" min="0" step="0.01" value={currentDebtText} onChange={event => setCurrentDebtText(event.target.value)} placeholder="أدخل الرصيد المستحق" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal" />
                  </label>
                </div>
                {!validDateRange && <p role="alert" className="text-xs font-semibold text-rose-700">تاريخ البداية يجب أن يسبق تاريخ النهاية أو يساويه.</p>}

                {validDateRange && columns.date >= 0 && columns.debit >= 0 && columns.credit >= 0 && (
                  <>
                    {statementMovements.length === 0
                      ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900">لم أجد حركات مدين أو دائن ضمن الفترة المحددة. راجع الأعمدة أو غيّر نطاق التاريخ.</p>
                      : <>
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500"><CalendarDays className="h-4 w-4" />{formatDate(fromDate)} — {formatDate(toDate)} · {statementMovements.length.toLocaleString("ar")} حركة</div>
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                          <MetricCard label="المدين / المسحوبات والفواتير" value={formatAmount(statementTotals.debits)} detail="مجموع الحركات التي تزيد المبلغ المستحق" tone="text-rose-700" />
                          <MetricCard label="الدائن / الدفعات" value={formatAmount(statementTotals.credits)} detail={`${statementTotals.paymentDays.toLocaleString("ar")} يومًا فيه دفعات`} tone="text-emerald-700" />
                          <MetricCard label="صافي حركة الفترة" value={`${statementTotals.net > 0 ? "+" : ""}${formatAmount(statementTotals.net)}`} detail={statementTotals.net > 0 ? "زاد المستحق خلال الفترة" : statementTotals.net < 0 ? "انخفض المستحق خلال الفترة" : "المدين والدائن متساويان"} tone={statementTotals.net > 0 ? "text-rose-700" : "text-emerald-700"} />
                          <MetricCard label="تغطية الدفعات للحركات المدينة" value={statementTotals.coverage === null ? "—" : `${statementTotals.coverage.toLocaleString("ar", { maximumFractionDigits: 1 })}%`} detail={paymentCoverageLabel} tone={statementTotals.coverage !== null && statementTotals.coverage >= 100 ? "text-emerald-700" : "text-amber-700"} />
                        </div>
                        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(260px,0.7fr)]">
                          <section className="rounded-2xl border border-slate-200 bg-white p-4">
                            <h4 className="font-bold text-slate-900">قراءة سلوك السداد</h4>
                            <div className="mt-3 grid gap-2 sm:grid-cols-2">
                              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-700">متوسط الدفعات الشهري وفق الفترة: <strong>{formatAmount(statementTotals.monthlyPaidAverage)}</strong></p>
                              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-700">متوسط الدفعة المسجلة: <strong>{formatAmount(statementTotals.averagePayment)}</strong></p>
                              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-700">متوسط الفاصل بين أيام الدفع: <strong>{statementTotals.averageGap === null ? "بيانات غير كافية" : `${Math.round(statementTotals.averageGap).toLocaleString("ar")} يومًا`}</strong></p>
                              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-700">القراءة: <strong>{paymentCoverageLabel}</strong></p>
                            </div>
                            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-5 text-amber-900">هذا يقيس قيمة وتكرار الدفعات فقط. إثبات الالتزام بمواعيد الأقساط يحتاج تواريخ استحقاق أو اتفاق دفع محفوظ.</p>
                          </section>
                          <section className="rounded-2xl border border-cyan-200 bg-cyan-50/60 p-4">
                            <h4 className="font-bold text-cyan-950">خطة سداد حسابية</h4>
                            <p className="mt-1 text-xs leading-5 text-cyan-900">{customerName || "الزبون"} · الرصيد المستحق {currentDebt === null ? "غير محدد" : formatAmount(currentDebt)}</p>
                            <label className="mt-3 block space-y-1.5 text-xs font-semibold text-cyan-950">
                              <span>مدة السداد المقترحة</span>
                              <select value={planMonths} onChange={event => setPlanMonths(Number(event.target.value))} className="w-full rounded-xl border border-cyan-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-900">
                                {[3, 6, 9, 12, 18, 24].map(months => <option key={months} value={months}>{months} شهرًا</option>)}
                              </select>
                            </label>
                            <div className="mt-3 space-y-2 rounded-xl bg-white p-3 text-xs">
                              <p>الدفعة الشهرية التقريبية: <strong>{monthlyPlan === null ? "أدخل الرصيد الحالي" : formatAmount(monthlyPlan)}</strong></p>
                              <p>البديل الأسبوعي التقريبي: <strong>{weeklyPlan === null ? "أدخل الرصيد الحالي" : formatAmount(weeklyPlan)}</strong></p>
                            </div>
                            <p className="mt-3 text-[11px] leading-5 text-cyan-900">{monthlyPlan !== null && monthlyPlan > statementTotals.monthlyPaidAverage && statementTotals.monthlyPaidAverage > 0 ? "القسط أعلى من متوسط دفعاته المرصود؛ تحقّق من قدرته قبل اعتماده." : "قارن القسط المقترح بمتوسط دفعاته وبقدرته الفعلية قبل الاتفاق."} لا تشمل الخطة مسحوبات جديدة أو فوائد.</p>
                          </section>
                        </div>
                        <section className="overflow-hidden rounded-2xl border border-slate-200">
                          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-800">الحركات التي دخلت في الدراسة</div>
                          <div className="max-h-64 overflow-auto">
                            <table className="w-full min-w-[640px] border-collapse text-right text-xs">
                              <thead className="sticky top-0 bg-slate-100 text-slate-700"><tr><th className="p-3">التاريخ</th><th className="p-3">البيان</th><th className="p-3">مدين</th><th className="p-3">دائن / دفعة</th></tr></thead>
                              <tbody className="divide-y divide-slate-100">
                                {statementMovements.slice(-30).reverse().map((movement, index) => <tr key={`${movement.date}-${index}`} className="hover:bg-slate-50">
                                  <td className="p-3">{formatDate(movement.date)}</td><td className="p-3">{movement.description || "—"}</td>
                                  <td className="p-3 font-semibold text-rose-700">{movement.debit ? formatAmount(movement.debit) : "—"}</td>
                                  <td className="p-3 font-semibold text-emerald-700">{movement.credit ? formatAmount(movement.credit) : "—"}</td>
                                </tr>)}
                              </tbody>
                            </table>
                          </div>
                          {statementMovements.length > 30 && <p className="border-t border-slate-100 p-2 text-center text-[11px] text-slate-500">يظهر آخر 30 صفًا من أصل {statementMovements.length.toLocaleString("ar")} حركة.</p>}
                        </section>
                      </>}
                  </>
                )}
              </>}
            </section>
          ) : (
            <section className="space-y-5">
              <div className="flex items-start gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4">
                <span className="rounded-xl bg-indigo-600 p-2 text-white"><BarChart3 className="h-5 w-5" /></span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">دراسة تغيّر أرصدة الزبائن</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-600">نقارن كل كشف بالكشف الذي سبقه؛ مثلًا 50 ثم 180 تعني زيادة صافية قدرها 130. قد تكون الزيادة مسحوبات إذا لم توجد دفعات أو قيود أخرى، لكن الأرصدة وحدها لا تثبت سبب التغيير.</p>
                </div>
              </div>
              <DateRangeFields fromDate={fromDate} toDate={toDate} onFromDateChange={setFromDate} onToDateChange={setToDate} />
              {!validDateRange && <p role="alert" className="text-xs font-semibold text-rose-700">تاريخ البداية يجب أن يسبق تاريخ النهاية أو يساويه.</p>}
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard label="تحديثات كشوف في الفترة" value={balanceStudy.updatesCount.toLocaleString("ar")} detail="اضغط لعرض تفاصيل كل كشف" tone="text-indigo-700" active={balanceDetail === "updates"} onClick={() => setBalanceDetail(current => current === "updates" ? null : "updates")} />
                <MetricCard label="إجمالي الزيادات بين الكشوف" value={formatAmount(balanceStudy.totalIncrease)} detail={`${balanceStudy.increasedCount.toLocaleString("ar")} زبائن · اضغط لأعلى 100 مسحوبات محتملة`} tone="text-rose-700" active={balanceDetail === "increases"} onClick={() => setBalanceDetail(current => current === "increases" ? null : "increases")} />
                <MetricCard label="إجمالي الانخفاضات بين الكشوف" value={formatAmount(balanceStudy.totalDecrease)} detail={`${balanceStudy.decreasedCount.toLocaleString("ar")} زبائن · اضغط لعرض التفاصيل`} tone="text-emerald-700" active={balanceDetail === "decreases"} onClick={() => setBalanceDetail(current => current === "decreases" ? null : "decreases")} />
                <MetricCard label="أرصدة مستحقة حاليًا" value={balanceStudy.currentDebtorCount.toLocaleString("ar")} detail="اضغط لعرض أعلى 100 رصيد حالي" tone="text-amber-700" active={balanceDetail === "currentDebtors"} onClick={() => setBalanceDetail(current => current === "currentDebtors" ? null : "currentDebtors")} />
              </div>
              {balanceDetail && <section className="space-y-3 rounded-2xl border border-indigo-100 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h4 className="font-bold text-slate-900">
                      {balanceDetail === "updates" ? "تفاصيل كشوف الفترة" : balanceDetail === "increases" ? "أعلى 100 مسحوبات محتملة / زيادة بين الكشوف" : balanceDetail === "decreases" ? "أعلى 100 انخفاض رصيد بين الكشوف" : "أعلى 100 رصيد مستحق حاليًا"}
                    </h4>
                    {(balanceDetail === "increases" || balanceDetail === "decreases") && <p className="mt-1 text-[11px] leading-5 text-amber-800">الزيادة والانخفاض صافي تغيّر بين كشفين؛ لا يثبت وحده أنه سحب أو دفعة. اضغط اسم الزبون لعرض الكشوف التي احتُسب منها التغيّر.</p>}
                  </div>
                  <button type="button" onClick={() => { setBalanceDetail(null); setExpandedUpdateId(null) }} aria-label="إغلاق تفاصيل الدراسة" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
                </div>

                {balanceDetail === "updates" && <div className="max-h-80 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[720px] text-right text-xs">
                    <thead className="sticky top-0 bg-slate-100 text-slate-700"><tr><th className="p-3">الكشف / التاريخ</th><th className="p-3">أرصدة متغيرة</th><th className="p-3">ارتفعت</th><th className="p-3">انخفضت</th><th className="p-3">إجمالي الزيادة</th><th className="p-3">إجمالي الانخفاض</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {balanceStudy.updates.map(update => {
                        const expanded = expandedUpdateId === update.id
                        const updateChanges = balanceStudy.rows.flatMap(row => row.intervals
                          .filter(interval => interval.importedAt === update.importedAt)
                          .map(interval => ({ row, interval })))
                        const date = parseDate(update.importedAt)
                        return <Fragment key={update.id}>
                          <tr className="hover:bg-slate-50">
                            <td className="p-3">
                              <button type="button" aria-expanded={expanded} onClick={() => setExpandedUpdateId(expanded ? null : update.id)} className="flex items-center gap-1.5 text-right font-semibold text-cyan-800 hover:underline">
                                {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                                {update.fileName} · {date ? formatDate(date) : update.importedAt}
                              </button>
                            </td>
                            <td className="p-3">{update.changedCount.toLocaleString("ar")}</td>
                            <td className="p-3 text-rose-700">{update.increasedCount.toLocaleString("ar")}</td>
                            <td className="p-3 text-emerald-700">{update.decreasedCount.toLocaleString("ar")}</td>
                            <td className="p-3 font-semibold text-rose-700">{formatAmount(update.totalIncrease)}</td>
                            <td className="p-3 font-semibold text-emerald-700">{formatAmount(update.totalDecrease)}</td>
                          </tr>
                          {expanded && <tr className="bg-indigo-50/40"><td colSpan={6} className="p-3">
                            {!updateChanges.length
                              ? <p className="text-xs text-slate-500">لا توجد تغيّرات في هذا الكشف مقارنةً بالسابق.</p>
                              : <div className="max-h-64 overflow-auto rounded-lg border border-indigo-100 bg-white">
                                <table className="w-full min-w-[640px] text-right text-[11px]">
                                  <thead className="sticky top-0 bg-indigo-50 text-indigo-950"><tr><th className="p-2.5">رقم الزبون</th><th className="p-2.5">الاسم</th><th className="p-2.5">السابق</th><th className="p-2.5">الجديد</th><th className="p-2.5">الفرق</th></tr></thead>
                                  <tbody className="divide-y divide-slate-100">{updateChanges.map(({ row, interval }, index) => <tr key={`${row.customerNumber}-${index}`}>
                                    <td className="p-2.5 font-mono">{row.customerNumber}</td><td className="p-2.5">{row.name || "—"}</td>
                                    <td className="p-2.5">{formatAmount(interval.oldBalance)}</td><td className="p-2.5">{formatAmount(interval.newBalance)}</td>
                                    <td className={`p-2.5 font-bold ${interval.difference > 0 ? "text-rose-700" : interval.difference < 0 ? "text-emerald-700" : "text-slate-600"}`}>{interval.difference > 0 ? "+" : ""}{formatAmount(interval.difference)}</td>
                                  </tr>)}</tbody>
                                </table>
                              </div>}
                          </td></tr>}
                        </Fragment>
                      })}
                      {!balanceStudy.updates.length && <tr><td colSpan={6} className="p-6 text-center text-slate-500">لا توجد كشوف مسجلة في الفترة.</td></tr>}
                    </tbody>
                  </table>
                </div>}

                {(balanceDetail === "increases" || balanceDetail === "decreases") && (() => {
                  const rows = balanceDetail === "increases" ? balanceStudy.highestIncreases100 : balanceStudy.highestDecreases100
                  const valueKey = balanceDetail === "increases" ? "totalIncrease" : "totalDecrease"
                  return rows.length
                    ? <ol className="max-h-96 space-y-2 overflow-auto">
                      {rows.map((row, index) => {
                        const expanded = expandedCustomerNumber === row.customerNumber
                        return <li key={row.customerNumber} className="rounded-xl border border-slate-100 bg-slate-50">
                          <button type="button" aria-expanded={expanded} onClick={() => setExpandedCustomerNumber(expanded ? null : row.customerNumber)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-right text-xs">
                            <span className="flex min-w-0 items-center gap-2"><span className="shrink-0 font-bold text-cyan-700">{(index + 1).toLocaleString("ar")}.</span><span className="truncate font-semibold">{row.name || "—"} · {row.customerNumber}</span>{expanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}</span>
                            <strong className={`shrink-0 ${balanceDetail === "increases" ? "text-rose-700" : "text-emerald-700"}`}>{formatAmount(row[valueKey])}</strong>
                          </button>
                          {expanded && <div className="p-3 pt-0"><BalanceIntervalsTable intervals={row.intervals} /></div>}
                        </li>
                      })}
                    </ol>
                    : <p className="rounded-xl bg-slate-50 p-4 text-xs text-slate-500">لا توجد تغيّرات من هذا النوع ضمن الفترة المحددة.</p>
                })()}

                {balanceDetail === "currentDebtors" && (balanceStudy.highestCurrentDebtors100.length
                  ? <ol className="max-h-96 space-y-2 overflow-auto">
                    {balanceStudy.highestCurrentDebtors100.map((record, index) => {
                      const movement = balanceMovementByNumber.get(record.customerNumber)
                      const expanded = expandedCustomerNumber === record.customerNumber
                      return <li key={record.customerNumber} className="rounded-xl border border-slate-100 bg-slate-50">
                        <button type="button" aria-expanded={expanded} onClick={() => setExpandedCustomerNumber(expanded ? null : record.customerNumber)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-right text-xs">
                          <span className="flex min-w-0 items-center gap-2"><span className="shrink-0 font-bold text-cyan-700">{(index + 1).toLocaleString("ar")}.</span><span className="truncate font-semibold">{record.name} · {record.customerNumber}</span>{expanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}</span>
                          <strong className="shrink-0 text-rose-700">{formatAmount(record.balance)}</strong>
                        </button>
                        {expanded && <div className="p-3 pt-0"><BalanceIntervalsTable intervals={movement?.intervals ?? []} /></div>}
                      </li>
                    })}
                  </ol>
                  : <p className="rounded-xl bg-slate-50 p-4 text-xs text-slate-500">لا توجد أرصدة مستحقة حاليًا.</p>)}
              </section>}
              {!balanceStudy.rows.length
                ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900"><AlertTriangle className="ml-1 inline h-4 w-4" />لا توجد تغيّرات أرصدة مسجلة ضمن الفترة. استورد كشوفًا مؤرخة ومتتابعة؛ الاستيراد الأول يُعدّ خط أساس ولا يُحتسب كمسحوبات للفترة.</div>
                : <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-800">تغيّر الرصيد بين الكشوف حسب الزبون</div>
                  <div className="max-h-80 overflow-auto">
                    <table className="w-full min-w-[980px] border-collapse text-right text-xs">
                      <thead className="sticky top-0 bg-slate-100 text-slate-700"><tr><th className="p-3">رقم الزبون</th><th className="p-3">الاسم / سجل الفترات</th><th className="p-3">إجمالي الزيادات</th><th className="p-3">إجمالي الانخفاضات</th><th className="p-3">صافي التغيّر</th><th className="p-3">الرصيد الحالي</th><th className="p-3">عدد الفترات</th></tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {balanceStudy.rows.map(row => {
                          const expanded = expandedCustomerNumber === row.customerNumber
                          const currentDirection = row.currentBalanceDirection === "receivable"
                            ? "مستحق لنا"
                            : row.currentBalanceDirection === "payable"
                              ? "مستحق للزبون"
                              : row.currentBalanceDirection === "unspecified" ? "اتجاه غير محدد" : "لا يوجد رصيد حالي"
                          return <Fragment key={row.customerNumber}>
                            <tr className="hover:bg-slate-50">
                              <td className="p-3 font-mono">{row.customerNumber}</td>
                              <td className="p-3 font-semibold">
                                <button type="button" aria-expanded={expanded} onClick={() => setExpandedCustomerNumber(expanded ? null : row.customerNumber)} className="flex items-center gap-1.5 text-right hover:text-cyan-800">
                                  {expanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
                                  <span>{row.name || "—"}</span><span className="text-[10px] font-normal text-slate-500">({row.intervals.length} كشف)</span>
                                </button>
                              </td>
                              <td className="p-3 font-semibold text-rose-700">{formatAmount(row.totalIncrease)}</td>
                              <td className="p-3 font-semibold text-emerald-700">{formatAmount(row.totalDecrease)}</td>
                              <td className={`p-3 font-bold ${row.netChange > 0 ? "text-rose-700" : row.netChange < 0 ? "text-emerald-700" : "text-slate-600"}`}>{row.netChange > 0 ? "+" : ""}{formatAmount(row.netChange)}</td>
                              <td className="p-3"><strong>{row.currentBalanceDirection ? formatAmount(row.currentBalance) : "—"}</strong><span className="mr-1 text-[10px] text-slate-500">{currentDirection}</span></td>
                              <td className="p-3">{row.intervals.length.toLocaleString("ar")}</td>
                            </tr>
                            {expanded && <tr className="bg-indigo-50/50">
                              <td colSpan={7} className="p-3">
                                <BalanceIntervalsTable intervals={row.intervals} />
                              </td>
                            </tr>}
                          </Fragment>
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>}
              {(balanceStudy.currentDebtors.length > 0 || balanceStudy.lowestCurrentDebtors.length > 0) && <div className="grid gap-4 lg:grid-cols-2">
                {balanceStudy.currentDebtors.length > 0 && <section className="rounded-2xl border border-slate-200 bg-white p-4">
                  <h4 className="flex items-center gap-2 font-bold text-slate-900"><TrendingUp className="h-4 w-4 text-amber-600" />أعلى الأرصدة المستحقة حاليًا</h4>
                  <ol className="mt-3 grid gap-2 sm:grid-cols-2">
                    {balanceStudy.currentDebtors.map((record, index) => {
                      const movement = balanceMovementByNumber.get(record.customerNumber)
                      const expanded = expandedCustomerNumber === record.customerNumber
                      return <li key={record.customerNumber} className="rounded-xl bg-slate-50 text-xs">
                        <button type="button" aria-expanded={expanded} onClick={() => setExpandedCustomerNumber(expanded ? null : record.customerNumber)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-right">
                          <span className="flex min-w-0 items-center gap-2"><span className="shrink-0 font-bold text-cyan-700">{(index + 1).toLocaleString("ar")}.</span><span className="truncate">{record.name}</span>{expanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}</span>
                          <strong className="shrink-0 tabular-nums text-rose-700">{formatAmount(record.balance)}</strong>
                        </button>
                        {expanded && <div className="px-3 pb-3"><BalanceIntervalsTable intervals={movement?.intervals ?? []} /></div>}
                      </li>
                    })}
                  </ol>
                </section>}
                {balanceStudy.lowestCurrentDebtors.length > 0 && <section className="rounded-2xl border border-cyan-100 bg-white p-4">
                  <h4 className="flex items-center gap-2 font-bold text-slate-900"><TrendingDown className="h-4 w-4 text-cyan-700" />أقل الأرصدة المستحقة حاليًا</h4>
                  <ol className="mt-3 grid gap-2 sm:grid-cols-2">
                    {balanceStudy.lowestCurrentDebtors.map((record, index) => {
                      const movement = balanceMovementByNumber.get(record.customerNumber)
                      const expanded = expandedCustomerNumber === record.customerNumber
                      return <li key={record.customerNumber} className="rounded-xl bg-cyan-50/60 text-xs">
                        <button type="button" aria-expanded={expanded} onClick={() => setExpandedCustomerNumber(expanded ? null : record.customerNumber)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-right">
                          <span className="flex min-w-0 items-center gap-2"><span className="shrink-0 font-bold text-cyan-700">{(index + 1).toLocaleString("ar")}.</span><span className="truncate">{record.name}</span>{expanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}</span>
                          <strong className="shrink-0 tabular-nums text-cyan-800">{formatAmount(record.balance)}</strong>
                        </button>
                        {expanded && <div className="px-3 pb-3"><BalanceIntervalsTable intervals={movement?.intervals ?? []} /></div>}
                      </li>
                    })}
                  </ol>
                </section>}
              </div>}
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-5 text-amber-900"><TrendingDown className="ml-1 inline h-3.5 w-3.5" />الزيادة أو الانخفاض بين كشفين هو تغيّر صافي الرصيد، وليس إثباتًا منفردًا لمسحوبات أو دفعات؛ قد تدخل فيه تسويات أو حركات أخرى. لتحديد المسحوبات والدفعات بدقة استخدم كشف الحساب المفصل.</p>
            </section>
          )}
        </div>
      </section>
    </div>
  )
}
