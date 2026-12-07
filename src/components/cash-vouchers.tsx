"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Check, Pencil, Printer, Save, Trash2, X } from "lucide-react"
import { centralStorageEnabled, centralStorageGet, centralStorageSet } from "../lib/central-storage"

type VoucherKind = "receipt" | "payment"
type VoucherPrintSelection = VoucherKind | "both"
type PaymentMethod = "cash" | "bank_transfer"
type VoucherCopyCount = 1 | 2 | 4 | 8
type PrintableVoucher = { kind: VoucherKind; record?: VoucherRecord; isDuplicate: boolean }

type VoucherRecord = {
  id: string
  number: string
  kind: VoucherKind
  date: string
  party: string
  transferOwner?: string
  amount: number
  amountInWords: string
  purpose: string
  paymentMethod: PaymentMethod
  paymentReference: string
  createdAt: string
}

type VoucherStore = { nextNumber: number; records: VoucherRecord[] }

const EMPTY_STORE: VoucherStore = { nextNumber: 1, records: [] }
const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}
const INPUT_CLASS = "mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100"

function localDateValue() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function formatVoucherNumber(value: number) {
  return String(value).padStart(7, "0")
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => HTML_ESCAPES[character])
}

function isVoucherRecord(value: unknown): value is VoucherRecord {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return typeof record.id === "string"
    && typeof record.number === "string"
    && (record.kind === "receipt" || record.kind === "payment")
    && typeof record.date === "string"
    && typeof record.party === "string"
    && typeof record.amount === "number"
    && typeof record.amountInWords === "string"
    && typeof record.purpose === "string"
    && (record.paymentMethod === "cash" || record.paymentMethod === "bank_transfer")
    && typeof record.paymentReference === "string"
    && typeof record.createdAt === "string"
}

function isVoucherStore(value: unknown): value is VoucherStore {
  if (!value || typeof value !== "object") return false
  const store = value as Record<string, unknown>
  return typeof store.nextNumber === "number"
    && Number.isSafeInteger(store.nextNumber)
    && store.nextNumber > 0
    && Array.isArray(store.records)
    && store.records.every(isVoucherRecord)
}

function voucherHtml(vouchers: PrintableVoucher[]) {
  const logoUrl = new URL("/bayt-aljumla-header-logo.png", window.location.origin).href
  const copy = ({ kind, record, isDuplicate }: PrintableVoucher) => {
    const isReceipt = kind === "receipt"
    const title = isReceipt ? "سند قبض" : "سند صرف"
    const partyLabel = isReceipt ? "استلمنا من السيد /" : "يصرف للسيد /"
    const name = record ? escapeHtml(record.party) : ""
    const transferOwner = record?.transferOwner ? escapeHtml(record.transferOwner) : ""
    const amount = record
      ? new Intl.NumberFormat("ar-PS", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(record.amount)
      : ""
    const words = record?.amountInWords ? escapeHtml(record.amountInWords) : ""
    const purpose = record?.purpose ? escapeHtml(record.purpose) : ""
    const date = record ? escapeHtml(record.date) : ""
    const number = record ? escapeHtml(record.number) : ""
    const paymentReference = record?.paymentReference ? escapeHtml(record.paymentReference) : ""
    const receiptChecked = record?.paymentMethod === "cash" ? "✓" : ""
    const transferChecked = record?.paymentMethod === "bank_transfer" ? "✓" : ""
    const paymentAmount = record ? `${amount} ₪` : ""
    const borderColor = isReceipt ? "#047857" : "#be123c"
    return `<article class="voucher ${isDuplicate ? "green-copy" : "white-copy"}">
      <header class="brand">
        <div class="company-name">سوبر ماركت بيت الجملة</div>
        <img class="brand-logo" src="${logoUrl}" alt="شعار بيت الجملة">
        <div class="company-address">غزة - دير البلح<br>شارع أبو عريف<br>هاتف: 0593400443</div>
      </header>
      <div class="doc-info">
        <div class="serial">رقم السند <strong>${number}</strong></div>
        <div class="voucher-title" style="--voucher-accent:${borderColor}">${title}<small>${isDuplicate ? "نسخة" : "الأصل"}</small></div>
        <div class="date">التاريخ: ${date}</div>
      </div>
      <div class="methods"><strong>طريقة الدفع:</strong><span><span class="check">${receiptChecked}</span>نقداً</span><span><span class="check">${transferChecked}</span>حوالة بنكية</span></div>
      <section class="content">
        <div class="field transfer-owner"><span class="field-label">اسم صاحب الحوالة:</span><span class="field-value">${transferOwner}</span></div>
        <div class="field party"><span class="field-label">${partyLabel}</span><span class="field-value">${name}</span></div>
        <div class="field amount"><span class="field-label">مبلغ وقدره بالأرقام:</span><strong class="field-value">${paymentAmount}</strong></div>
        <div class="field words"><span class="field-label">المبلغ كتابةً:</span><span class="field-value">${words}</span></div>
        <div class="field purpose"><span class="field-label">وذلك عن:</span><span class="field-value">${purpose}</span></div>
        <div class="field payment-reference"><span class="field-label">رقم الحوالة / المرجع:</span><span class="field-value">${paymentReference}</span></div>
      </section>
      <section class="signatures"><div class="signature">توقيع أمين الصندوق</div><div class="signature">${isReceipt ? "توقيع الدافع" : "توقيع المستلم"}</div></section>
    </article>`
  }
  const pages: PrintableVoucher[][] = []
  for (let index = 0; index < vouchers.length; index += 8) pages.push(vouchers.slice(index, index + 8))

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>سندات القبض والصرف</title><style>
    @page{size:A4 portrait;margin:4mm}
    *{box-sizing:border-box}
    html,body{width:202mm;height:289mm;margin:0;color:#172033;font-family:Arial,sans-serif;font-size:10px;line-height:1.3}
    .sheet{display:grid;width:202mm;height:289mm;grid-template-rows:repeat(var(--count),minmax(0,1fr));gap:1mm;break-after:page;page-break-after:always}
    .sheet:last-child{break-after:auto;page-break-after:auto}
    .voucher{display:flex;min-width:0;min-height:0;flex-direction:column;border:1px solid #64748b;padding:3mm 4mm;background:#fff;break-inside:avoid;overflow:hidden}
    .voucher.green-copy{background:#e8f3e8}
    .brand{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:6px;border-bottom:2px solid #334155;padding-bottom:3px}
    .company-name{font-size:16px;font-weight:800}
    .brand-logo{display:block;width:34mm;height:19mm;object-fit:contain}
    .company-address{text-align:left;font-size:9px;line-height:1.5}
    .doc-info{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:6px;margin-top:3px}
    .serial{color:#9f1239;font-size:15px;font-weight:bold;white-space:nowrap}
    .serial strong{margin-right:3px}
    .voucher-title{min-width:29mm;border:1.5px solid var(--voucher-accent);border-radius:12px;padding:2px 8px;color:var(--voucher-accent);font-size:15px;font-weight:bold;text-align:center}
    .voucher-title small{display:block;color:#475569;font-size:8px;font-weight:normal}
    .date{text-align:left;font-size:10px}
    .methods{display:flex;align-items:center;gap:12px;margin-top:3px;padding:2px;font-size:9px}
    .check{display:inline-flex;width:11px;height:11px;align-items:center;justify-content:center;margin-left:4px;border:1px solid #334155;font-size:9px;font-weight:bold}
    .content{display:grid;flex:1;min-height:0;grid-template-columns:1fr 1fr;grid-template-rows:repeat(3,minmax(0,1fr));align-items:stretch;margin-top:2px}
    .field{display:flex;min-width:0;align-items:center;gap:5px;padding:2px 4px;overflow:hidden}
    .field-label{flex:none;font-weight:bold}
    .field-value{display:flex;min-width:0;min-height:1.6em;flex:1;align-items:center;overflow-wrap:anywhere;border-bottom:1px dotted #64748b;padding:0 2px}
    .amount strong{font-size:13px}
    .signatures{display:grid;grid-template-columns:repeat(2,1fr);gap:24px;margin-top:auto;padding-top:5mm;text-align:center;font-size:9px}
    .signature{border-top:1px solid #475569;padding-top:3px}
    @media print{html,body{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
    [data-count="3"] .voucher,[data-count="4"] .voucher{padding:1.8mm 2.5mm}
    [data-count="3"] .brand-logo,[data-count="4"] .brand-logo{width:26mm;height:12mm}
    [data-count="3"] .brand,[data-count="4"] .brand{gap:4px;padding-bottom:1px}
    [data-count="3"] .company-name,[data-count="4"] .company-name{font-size:12px}
    [data-count="3"] .company-address,[data-count="4"] .company-address{font-size:7px}
    [data-count="3"] .doc-info,[data-count="4"] .doc-info{margin-top:1px}
    [data-count="3"] .serial,[data-count="3"] .voucher-title,[data-count="4"] .serial,[data-count="4"] .voucher-title{font-size:11px}
    [data-count="3"] .voucher-title,[data-count="4"] .voucher-title{min-width:22mm;padding:1px 4px}
    [data-count="3"] .voucher-title small,[data-count="4"] .voucher-title small{font-size:6px}
    [data-count="3"] .date,[data-count="3"] .methods,[data-count="3"] .field,[data-count="4"] .date,[data-count="4"] .methods,[data-count="4"] .field{font-size:7px}
    [data-count="3"] .methods,[data-count="4"] .methods{gap:7px;margin-top:1px;padding:0}
    [data-count="3"] .check,[data-count="4"] .check{width:8px;height:8px;font-size:7px}
    [data-count="3"] .content,[data-count="4"] .content{margin-top:0}
    [data-count="3"] .field,[data-count="4"] .field{gap:3px;padding:0 2px}
    [data-count="3"] .amount strong,[data-count="4"] .amount strong{font-size:9px}
    [data-count="3"] .signatures,[data-count="4"] .signatures{gap:14px;padding-top:2mm;font-size:7px}
    [data-count="3"] .signature,[data-count="4"] .signature{padding-top:1px}
    [data-count="5"] .voucher,[data-count="6"] .voucher,[data-count="7"] .voucher,[data-count="8"] .voucher{padding:1mm 1.5mm}
    [data-count="5"] .brand,[data-count="6"] .brand,[data-count="7"] .brand,[data-count="8"] .brand{grid-template-columns:1fr auto 1fr;gap:2px;padding-bottom:1px}
    [data-count="5"] .brand-logo,[data-count="6"] .brand-logo,[data-count="7"] .brand-logo,[data-count="8"] .brand-logo{width:17mm;height:7mm}
    [data-count="5"] .company-name,[data-count="6"] .company-name,[data-count="7"] .company-name,[data-count="8"] .company-name{font-size:8px}
    [data-count="5"] .company-address,[data-count="6"] .company-address,[data-count="7"] .company-address,[data-count="8"] .company-address{font-size:5px;line-height:1.2}
    [data-count="5"] .doc-info,[data-count="6"] .doc-info,[data-count="7"] .doc-info,[data-count="8"] .doc-info{gap:2px;margin-top:0}
    [data-count="5"] .serial,[data-count="5"] .voucher-title,[data-count="6"] .serial,[data-count="6"] .voucher-title,[data-count="7"] .serial,[data-count="7"] .voucher-title,[data-count="8"] .serial,[data-count="8"] .voucher-title{font-size:7px}
    [data-count="5"] .voucher-title,[data-count="6"] .voucher-title,[data-count="7"] .voucher-title,[data-count="8"] .voucher-title{min-width:15mm;border-width:1px;padding:0 2px}
    [data-count="5"] .voucher-title small,[data-count="6"] .voucher-title small,[data-count="7"] .voucher-title small,[data-count="8"] .voucher-title small{font-size:5px}
    [data-count="5"] .date,[data-count="5"] .methods,[data-count="5"] .field,[data-count="6"] .date,[data-count="6"] .methods,[data-count="6"] .field,[data-count="7"] .date,[data-count="7"] .methods,[data-count="7"] .field,[data-count="8"] .date,[data-count="8"] .methods,[data-count="8"] .field{font-size:5px}
    [data-count="5"] .methods,[data-count="6"] .methods,[data-count="7"] .methods,[data-count="8"] .methods{gap:4px;margin-top:0;padding:0}
    [data-count="5"] .check,[data-count="6"] .check,[data-count="7"] .check,[data-count="8"] .check{width:6px;height:6px;margin-left:2px;font-size:5px}
    [data-count="5"] .content,[data-count="6"] .content,[data-count="7"] .content,[data-count="8"] .content{margin-top:0}
    [data-count="5"] .field,[data-count="6"] .field,[data-count="7"] .field,[data-count="8"] .field{gap:2px;padding:0 1px}
    [data-count="5"] .amount strong,[data-count="6"] .amount strong,[data-count="7"] .amount strong,[data-count="8"] .amount strong{font-size:6px}
    [data-count="5"] .signatures,[data-count="6"] .signatures,[data-count="7"] .signatures,[data-count="8"] .signatures{gap:8px;padding-top:1mm;font-size:5px}
    [data-count="5"] .signature,[data-count="6"] .signature,[data-count="7"] .signature,[data-count="8"] .signature{padding-top:1px}
    </style></head><body>${pages.map(page => `<main class="sheet" data-count="${page.length}" style="--count:${page.length}">${page.map(copy).join("")}</main>`).join("")}</body></html>`
}

function createBlankVouchers(
  selection: VoucherPrintSelection,
  formsPerType: VoucherCopyCount,
  includeDuplicates: boolean,
): PrintableVoucher[] {
  const kinds: VoucherKind[] = selection === "both" ? ["receipt", "payment"] : [selection]
  const vouchers: PrintableVoucher[] = []
  for (let index = 0; index < formsPerType; index++) {
    for (const kind of kinds) {
      vouchers.push({ kind, isDuplicate: false })
      if (includeDuplicates) vouchers.push({ kind, isDuplicate: true })
    }
  }
  return vouchers
}

function createSavedVouchers(record: VoucherRecord, includeDuplicate: boolean): PrintableVoucher[] {
  const vouchers: PrintableVoucher[] = [{ kind: record.kind, record, isDuplicate: false }]
  if (includeDuplicate) vouchers.push({ kind: record.kind, record, isDuplicate: true })
  return vouchers
}

function printHtml(printWindow: Window, html: string) {
  printWindow.document.open()
  printWindow.document.write(html)
  printWindow.document.close()

  let printStarted = false
  const startPrint = () => {
    if (printStarted || printWindow.closed) return
    printStarted = true
    printWindow.focus()
    printWindow.print()
    printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true })
  }
  const pendingLogos = Array.from(printWindow.document.querySelectorAll<HTMLImageElement>(".brand-logo"))
    .filter(logo => !logo.complete)
  if (pendingLogos.length) {
    let remaining = pendingLogos.length
    const logoReady = () => {
      remaining -= 1
      if (remaining === 0) startPrint()
    }
    pendingLogos.forEach(logo => {
      logo.addEventListener("load", logoReady, { once: true })
      logo.addEventListener("error", logoReady, { once: true })
    })
    printWindow.setTimeout(startPrint, 1500)
  } else {
    printWindow.setTimeout(startPrint, 100)
  }
}

function printVoucher(vouchers: PrintableVoucher[]) {
  const printWindow = window.open("", "_blank", "width=800,height=700")
  if (!printWindow) return false
  printHtml(printWindow, voucherHtml(vouchers))
  return true
}

export function CashVouchers({ username }: { username: string }) {
  const storageKey = `bayt_wholesale_cash_vouchers:${username.normalize("NFKC").trim().toLocaleLowerCase("en-US")}`
  const [store, setStore] = useState<VoucherStore>(EMPTY_STORE)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [kind, setKind] = useState<VoucherKind>("receipt")
  const [printSelection, setPrintSelection] = useState<VoucherPrintSelection>("receipt")
  const [formsPerType, setFormsPerType] = useState<VoucherCopyCount>(2)
  const [includeDuplicates, setIncludeDuplicates] = useState(false)
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null)
  const [number, setNumber] = useState(formatVoucherNumber(1))
  const [date, setDate] = useState(localDateValue)
  const [party, setParty] = useState("")
  const [transferOwner, setTransferOwner] = useState("")
  const [amount, setAmount] = useState("")
  const [amountInWords, setAmountInWords] = useState("")
  const [purpose, setPurpose] = useState("")
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash")
  const [paymentReference, setPaymentReference] = useState("")

  const clearVoucherForm = () => {
    setEditingVoucherId(null)
    setKind("receipt")
    setNumber(formatVoucherNumber(store.nextNumber))
    setDate(localDateValue())
    setParty("")
    setTransferOwner("")
    setAmount("")
    setAmountInWords("")
    setPurpose("")
    setPaymentMethod("cash")
    setPaymentReference("")
  }

  const startEditingVoucher = (record: VoucherRecord) => {
    setError("")
    setNotice("")
    setEditingVoucherId(record.id)
    setKind(record.kind)
    setNumber(record.number)
    setDate(record.date)
    setParty(record.party)
    setTransferOwner(record.transferOwner ?? "")
    setAmount(String(record.amount))
    setAmountInWords(record.amountInWords)
    setPurpose(record.purpose)
    setPaymentMethod(record.paymentMethod)
    setPaymentReference(record.paymentReference)
    document.getElementById("cash-voucher-form")?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  useEffect(() => {
    let active = true
    setLoadedKey(null)
    setError("")
    const load = async () => {
      try {
        const stored = centralStorageEnabled
          ? await centralStorageGet<VoucherStore>(storageKey)
          : JSON.parse(localStorage.getItem(storageKey) ?? "null") as VoucherStore | null
        if (stored && !isVoucherStore(stored)) throw new Error("بيانات السندات المحفوظة غير صالحة.")
        if (!active) return
        const nextStore = stored ?? EMPTY_STORE
        setStore(nextStore)
        setNumber(formatVoucherNumber(nextStore.nextNumber))
        setLoadedKey(storageKey)
      } catch (cause) {
        if (active) setError(cause instanceof Error ? `تعذر تحميل السندات: ${cause.message}` : "تعذر تحميل السندات.")
      }
    }
    void load()
    return () => { active = false }
  }, [storageKey])

  const saveVoucher = async (printAfterSave: boolean) => {
    if (busy || loadedKey !== storageKey) return
    setError("")
    setNotice("")
    const normalizedNumber = number.trim().padStart(7, "0")
    const parsedAmount = Number(amount)
    if (!/^\d{1,7}$/.test(number.trim()) || store.records.some(record =>
      record.number === normalizedNumber && record.id !== editingVoucherId,
    )) {
      setError("أدخل رقم سند من 1 إلى 7 أرقام، غير مستخدم من قبل.")
      return
    }
    if (!date || !party.trim() || !purpose.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError("أكمل التاريخ واسم الطرف وسبب السند، وأدخل مبلغاً أكبر من صفر.")
      return
    }

    const printWindow = printAfterSave ? window.open("", "_blank", "width=800,height=700") : null
    setBusy(true)
    const serialValue = Number(normalizedNumber)
    const existingRecord = editingVoucherId
      ? store.records.find(item => item.id === editingVoucherId)
      : undefined
    if (editingVoucherId && !existingRecord) {
      setError("تعذر العثور على السند المراد تعديله؛ أعد تحميل قائمة السندات.")
      return
    }
    const record: VoucherRecord = {
      id: existingRecord?.id ?? (typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
      number: normalizedNumber,
      kind,
      date,
      party: party.trim(),
      transferOwner: transferOwner.trim(),
      amount: Math.round((parsedAmount + Number.EPSILON) * 100) / 100,
      amountInWords: amountInWords.trim(),
      purpose: purpose.trim(),
      paymentMethod,
      paymentReference: paymentReference.trim(),
      createdAt: existingRecord?.createdAt ?? new Date().toISOString(),
    }
    const nextStore: VoucherStore = {
      nextNumber: Math.max(store.nextNumber, serialValue + 1),
      records: existingRecord
        ? store.records.map(item => item.id === record.id ? record : item)
        : [record, ...store.records],
    }

    try {
      if (centralStorageEnabled) await centralStorageSet(storageKey, nextStore)
      else localStorage.setItem(storageKey, JSON.stringify(nextStore))
      setStore(nextStore)
      setEditingVoucherId(null)
      setNumber(formatVoucherNumber(nextStore.nextNumber))
      setKind("receipt")
      setDate(localDateValue())
      setParty("")
      setTransferOwner("")
      setAmount("")
      setAmountInWords("")
      setPurpose("")
      setPaymentReference("")
      setPaymentMethod("cash")
      setNotice(`${existingRecord ? "تم تحديث" : "تم حفظ"} ${kind === "receipt" ? "سند القبض" : "سند الصرف"} رقم ${record.number} دون التأثير على رصيد الصندوق.`)
      if (printAfterSave) {
        if (printWindow) {
          printHtml(printWindow, voucherHtml(createSavedVouchers(record, includeDuplicates)))
        } else {
          setError("تم حفظ السند، لكن تعذرت الطباعة لأن المتصفح منع النافذة المنبثقة.")
        }
      }
    } catch (cause) {
      if (printWindow && !printWindow.closed) printWindow.close()
      setError(cause instanceof Error ? `تعذر حفظ السند: ${cause.message}` : "تعذر حفظ السند.")
    } finally {
      setBusy(false)
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void saveVoucher(false)
  }

  const printBlank = () => {
    setError("")
    setNotice("")
    if (!printVoucher(createBlankVouchers(printSelection, formsPerType, includeDuplicates))) {
      setError("تعذر فتح نافذة الطباعة؛ اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.")
    }
  }

  const deleteVoucher = async (record: VoucherRecord) => {
    if (busy || !window.confirm(`هل تريد حذف سند ${record.kind === "receipt" ? "القبض" : "الصرف"} رقم ${record.number}؟`)) return
    setBusy(true)
    setError("")
    setNotice("")
    const nextStore = { ...store, records: store.records.filter(item => item.id !== record.id) }
    try {
      if (centralStorageEnabled) await centralStorageSet(storageKey, nextStore)
      else localStorage.setItem(storageKey, JSON.stringify(nextStore))
      setStore(nextStore)
      if (editingVoucherId === record.id) clearVoucherForm()
      setNotice(`تم حذف السند رقم ${record.number}.`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حذف السند: ${cause.message}` : "تعذر حذف السند.")
    } finally {
      setBusy(false)
    }
  }

  if (loadedKey !== storageKey && !error) return null

  return (
    <main className="min-h-full bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">سندات القبض والصرف</h1>
          <p className="mt-1 text-sm text-slate-600">نماذج مستقلة بترويسة بيت الجملة؛ يمكنك طباعة سند فارغ للكتابة اليدوية أو تعبئته وحفظه على المنصة.</p>
        </header>

        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}
        {notice && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><Check className="h-4 w-4" />{notice}</div>}

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <h2 className="text-base font-bold text-slate-900">طباعة نموذج فارغ للكتابة اليدوية</h2>
          <p className="mt-1 text-xs text-slate-500">حدد نوع السند وعدد النماذج لكل نوع، واختر إن كنت تريد نسخة خضراء بعد كل أصل. عند اختيار القبض والصرف تطبع النماذج بالتناوب.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold text-slate-700">1. ماذا تريد أن تطبع؟
              <select value={printSelection} onChange={event => setPrintSelection(event.target.value as VoucherPrintSelection)} className={INPUT_CLASS}>
                <option value="receipt">سند قبض فقط</option>
                <option value="payment">سند صرف فقط</option>
                <option value="both">سند قبض مع سند صرف</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-700">2. عدد النماذج لكل نوع
            <select value={formsPerType} onChange={event => setFormsPerType(Number(event.target.value) as VoucherCopyCount)} className={INPUT_CLASS}>
              <option value={1}>نسخة واحدة</option>
              <option value={2}>نسختان</option>
              <option value={4}>4 نماذج</option>
              <option value={8}>8 نماذج</option>
            </select>
            </label>
            <label className="flex items-center gap-2 self-end rounded-xl border border-slate-200 px-3 py-3 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={includeDuplicates} onChange={event => setIncludeDuplicates(event.target.checked)} className="h-4 w-4 accent-emerald-700" />
              3. اطبع نسخة خضراء بعد كل أصل
            </label>
          </div>
          {printSelection === "both" && <p className="mt-2 text-xs text-slate-500">ستطبع {formsPerType} نماذج قبض و{formsPerType} نماذج صرف بالتناوب. مع النسخ الإضافية ستظهر كل نسخة خضراء مباشرة بعد أصلها.</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={printBlank} className="inline-flex items-center gap-2 rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-800"><Printer className="h-4 w-4" />طباعة النماذج المحددة</button>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4">
            <h2 className="text-base font-bold text-slate-900">تعبئة السند على المنصة</h2>
            <p className="mt-1 text-xs text-slate-500">السندات المحفوظة هنا مستقلة عن الصندوق ولا تغيّر أرصدته أو قيوده. طباعة السند المحفوظ تطبع أصله ونسخته الخضراء عند تفعيل الخيار أعلاه.</p>
          </div>
          <form id="cash-voucher-form" onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-semibold text-slate-700">نوع السند
                <select value={kind} onChange={event => setKind(event.target.value as VoucherKind)} className={INPUT_CLASS}>
                  <option value="receipt">سند قبض</option>
                  <option value="payment">سند صرف</option>
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-700">رقم السند
                <input required inputMode="numeric" maxLength={7} value={number} onChange={event => setNumber(event.target.value)} className={INPUT_CLASS} />
              </label>
              <label className="text-xs font-semibold text-slate-700">التاريخ
                <input required type="date" value={date} onChange={event => setDate(event.target.value)} className={INPUT_CLASS} />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">{kind === "receipt" ? "استلمنا من" : "يصرف للسيد / الجهة"}
                <input required value={party} onChange={event => setParty(event.target.value)} className={INPUT_CLASS} />
              </label>
              <label className="text-xs font-semibold text-slate-700">المبلغ (₪)
                <input required type="number" min="0.01" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} className={`${INPUT_CLASS} text-left font-mono`} dir="ltr" />
              </label>
            </div>
            <label className="block text-xs font-semibold text-slate-700">اسم صاحب الحوالة (اختياري)
              <input value={transferOwner} onChange={event => setTransferOwner(event.target.value)} className={INPUT_CLASS} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">المبلغ كتابةً
              <input value={amountInWords} onChange={event => setAmountInWords(event.target.value)} className={INPUT_CLASS} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">وذلك عن
              <textarea required rows={2} value={purpose} onChange={event => setPurpose(event.target.value)} className={`${INPUT_CLASS} resize-y`} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">طريقة الدفع
                <select value={paymentMethod} onChange={event => setPaymentMethod(event.target.value as PaymentMethod)} className={INPUT_CLASS}>
                  <option value="cash">نقداً</option>
                  <option value="bank_transfer">حوالة بنكية</option>
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-700">رقم الحوالة / المرجع (اختياري)
                <input value={paymentReference} onChange={event => setPaymentReference(event.target.value)} className={INPUT_CLASS} />
              </label>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              <button type="submit" disabled={busy || loadedKey !== storageKey} className="inline-flex items-center gap-2 rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-50"><Save className="h-4 w-4" />{busy ? "جارٍ الحفظ..." : editingVoucherId ? "حفظ التعديلات" : "حفظ السند"}</button>
              <button type="button" onClick={() => void saveVoucher(true)} disabled={busy || loadedKey !== storageKey} className="inline-flex items-center gap-2 rounded-xl border border-cyan-700 px-4 py-2.5 text-sm font-semibold text-cyan-800 hover:bg-cyan-50 disabled:cursor-not-allowed disabled:opacity-50"><Printer className="h-4 w-4" />حفظ وطباعة</button>
              {editingVoucherId && <button type="button" onClick={clearVoucherForm} disabled={busy} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><X className="h-4 w-4" />إلغاء التعديل</button>}
            </div>
          </form>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-4 sm:p-5">
            <h2 className="text-base font-bold text-slate-900">السندات المحفوظة على المنصة</h2>
            <p className="mt-1 text-xs text-slate-500">{store.records.length.toLocaleString("ar")} سند محفوظ — دون تأثير على أرصدة الصندوق.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-sm">
              <thead><tr className="bg-slate-50 text-xs text-slate-600"><th className="px-4 py-3 text-right">رقم السند</th><th className="px-4 py-3 text-right">النوع</th><th className="px-4 py-3 text-right">التاريخ</th><th className="px-4 py-3 text-right">الطرف</th><th className="px-4 py-3 text-right">المبلغ</th><th className="px-4 py-3 text-right">إجراءات</th></tr></thead>
              <tbody>
                {store.records.map(record => <tr key={record.id} className="border-t border-slate-100">
                  <td className="px-4 py-3 font-mono">{record.number}</td>
                  <td className={`px-4 py-3 font-semibold ${record.kind === "receipt" ? "text-emerald-700" : "text-rose-700"}`}>{record.kind === "receipt" ? "قبض" : "صرف"}</td>
                  <td className="px-4 py-3">{record.date}</td>
                  <td className="px-4 py-3">{record.party}</td>
                  <td className="px-4 py-3 font-mono">{new Intl.NumberFormat("ar-PS", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(record.amount)} ₪</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => { if (!printVoucher(createSavedVouchers(record, includeDuplicates))) setError("تعذر فتح نافذة الطباعة؛ اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.") }} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-cyan-800 hover:bg-cyan-50"><Printer className="h-3.5 w-3.5" />طباعة</button>
                      <button type="button" onClick={() => startEditingVoucher(record)} disabled={busy} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"><Pencil className="h-3.5 w-3.5" />تعديل</button>
                      <button type="button" onClick={() => void deleteVoucher(record)} disabled={busy} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" />حذف</button>
                    </div>
                  </td>
                </tr>)}
                {!store.records.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">لا توجد سندات محفوظة بعد.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  )
}
