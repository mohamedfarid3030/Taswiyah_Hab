"use client"

import { useMemo, useState } from "react"
import * as XLSX from "xlsx"
import { Check, Download, FileSpreadsheet, Upload } from "lucide-react"

type SourceColumns = {
  name: number
  quantity: number
  salePrice: number
}

type SourceFile = {
  name: string
  sheetName: string
  headers: string[]
  rows: unknown[][]
  columns: SourceColumns
}

type TemplateFile = {
  name: string
  data: ArrayBuffer
  sheetName: string
  headerRow: number
  headers: string[]
  prefixRows: unknown[][]
  worksheet: XLSX.WorkSheet
}

type ProductRow = {
  name: string
  quantity: number
  salePrice: number
}

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
}

function findHeaderIndex(headers: string[], aliases: string[]): number {
  const normalizedAliases = aliases.map(normalizeHeader)
  return headers.findIndex(header => normalizedAliases.includes(normalizeHeader(header)))
}

function findSourceHeader(sheet: XLSX.WorkSheet): { headerRow: number; headers: string[] } | null {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: true })
  for (let headerRow = 0; headerRow < Math.min(rows.length, 40); headerRow += 1) {
    const headers = rows[headerRow].map(value => String(value ?? "").trim())
    const hasName = findHeaderIndex(headers, ["إسم الصنف", "اسم الصنف", "اسم المنتج", "الصنف"]) >= 0
    const hasQuantity = findHeaderIndex(headers, ["الرصيد", "الكمية", "كمية المخزون", "المخزون"]) >= 0
    if (hasName && hasQuantity) return { headerRow, headers }
  }
  return null
}

function parseSourceFile(name: string, data: ArrayBuffer): SourceFile {
  const workbook = XLSX.read(data, { type: "array", cellDates: false })
  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName]
    const header = findSourceHeader(worksheet)
    if (!header) continue
    const headers = header.headers
    const columns = {
      name: findHeaderIndex(headers, ["إسم الصنف", "اسم الصنف", "اسم المنتج", "الصنف"]),
      quantity: findHeaderIndex(headers, ["الرصيد", "الكمية", "كمية المخزون", "المخزون"]),
      salePrice: findHeaderIndex(headers, ["سعر البيع الأول", "سعر البيع", "السعر"]),
    }
    return {
      name,
      sheetName,
      headers,
      rows: XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        defval: "",
        raw: true,
        range: header.headerRow + 1,
      }),
      columns,
    }
  }
  throw new Error("لم أجد في ملف الأصناف أعمدة اسم الصنف والرصيد. تأكد من اختيار كشف بيت الجملة الصحيح.")
}

function parseTemplateFile(name: string, data: ArrayBuffer): TemplateFile {
  const workbook = XLSX.read(data, { type: "array", cellDates: false })
  const sheetName = workbook.SheetNames.find(sheet => normalizeHeader(sheet) === normalizeHeader("المنتجات"))
  if (!sheetName) throw new Error("القالب لا يحتوي على شيت باسم «المنتجات».")
  const worksheet = workbook.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: "", raw: true })
  const headerRow = rows.findIndex(row =>
    findHeaderIndex(row.map(value => String(value ?? "").trim()), ["اسم المنتج"]) >= 0
  )
  if (headerRow < 0) throw new Error("لم أجد صف عناوين المنتجات في شيت «المنتجات» بالقالب.")
  const headers = rows[headerRow].map(value => String(value ?? "").trim())
  if (findHeaderIndex(headers, ["السعر"]) < 0 || findHeaderIndex(headers, ["المخزون"]) < 0) {
    throw new Error("القالب ناقصه أحد العمودين المطلوبين: السعر أو المخزون.")
  }
  return {
    name,
    data,
    sheetName,
    headerRow,
    headers,
    prefixRows: rows.slice(0, headerRow),
    worksheet,
  }
}

function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  const normalized = String(value ?? "")
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/٬/g, "")
    .replace(/٫/g, ".")
    .replace(/,/g, "")
    .trim()
  if (!normalized) return null
  const number = Number(normalized)
  return Number.isFinite(number) ? number : null
}

function cellText(value: unknown): string {
  return String(value ?? "").trim()
}

function selectedProducts(source: SourceFile): ProductRow[] {
  return source.rows.flatMap(row => {
    const rawName = row[source.columns.name]
    const name = String(rawName ?? "")
    const quantity = numericValue(row[source.columns.quantity]) ?? 0
    const salePrice = numericValue(row[source.columns.salePrice])
    if (!name.trim() || salePrice == null) return []
    return [{ name, quantity, salePrice }]
  }).sort((left, right) => {
    const leftInStock = left.quantity > 0
    const rightInStock = right.quantity > 0
    return Number(rightInStock) - Number(leftInStock)
  })
}

function buildTemplateWorkbook(template: TemplateFile, source: SourceFile, products: ProductRow[]): ArrayBuffer {
  const workbook = XLSX.read(template.data, { type: "array", cellDates: false })
  const columns = {
    name: findHeaderIndex(template.headers, ["اسم المنتج"]),
    description: findHeaderIndex(template.headers, ["الوصف"]),
    price: findHeaderIndex(template.headers, ["السعر"]),
    stock: findHeaderIndex(template.headers, ["المخزون"]),
  }
  const rows = products.map(product => {
    const row: unknown[] = Array(template.headers.length).fill("")
    row[columns.name] = product.name
    if (columns.description >= 0) row[columns.description] = ""
    row[columns.price] = product.salePrice
    row[columns.stock] = product.quantity
    return row
  })
  const worksheet = XLSX.utils.aoa_to_sheet([
    ...template.prefixRows,
    template.headers,
    ...rows,
  ])
  for (const property of ["!cols", "!rows", "!merges", "!sheetViews", "!sheetFormat", "!margins"] as const) {
    if (template.worksheet[property]) worksheet[property] = template.worksheet[property]
  }
  worksheet["!autofilter"] = {
    ref: `A${template.headerRow + 1}:${XLSX.utils.encode_col(Math.max(0, template.headers.length - 1))}${template.headerRow + products.length + 1}`,
  }
  workbook.Sheets[template.sheetName] = worksheet
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" })
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("ar", { maximumFractionDigits: 3 }).format(value)
}

export function ProductTemplateTool() {
  const [source, setSource] = useState<SourceFile | null>(null)
  const [template, setTemplate] = useState<TemplateFile | null>(null)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

  const products = useMemo(() => source ? selectedProducts(source) : [], [source])
  const missingPriceCount = useMemo(() => source
    ? source.rows.filter(row =>
      cellText(row[source.columns.name]) &&
      numericValue(row[source.columns.salePrice]) == null
    ).length
    : 0, [source])
  const inStockCount = products.filter(product => product.quantity > 0).length
  const outOfStockCount = products.length - inStockCount

  const loadSource = async (file?: File) => {
    if (!file) return
    setSource(null)
    setError("")
    setSuccess("")
    try {
      setSource(parseSourceFile(file.name, await file.arrayBuffer()))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت قراءة ملف الأصناف.")
    }
  }

  const loadTemplate = async (file?: File) => {
    if (!file) return
    setTemplate(null)
    setError("")
    setSuccess("")
    try {
      setTemplate(parseTemplateFile(file.name, await file.arrayBuffer()))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت قراءة قالب المنتجات.")
    }
  }

  const downloadProducts = () => {
    if (!source || !template) return
    setError("")
    setSuccess("")
    try {
      const data = buildTemplateWorkbook(template, source, products)
      const blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = "منتجات-بيت-الجملة-المتوفرة.xlsx"
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setSuccess(`تم تجهيز ${products.length.toLocaleString("ar")} صنف بالترتيب المطلوب حسب قالب المنتجات.`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر إنشاء ملف المنتجات: ${cause.message}` : "تعذر إنشاء ملف المنتجات.")
    }
  }

  const changeSourceColumn = (key: keyof SourceColumns, value: string) => {
    const index = Number(value)
    if (!Number.isInteger(index) || index < 0) return
    setSource(previous => previous ? { ...previous, columns: { ...previous.columns, [key]: index } } : previous)
  }

  return (
    <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-6">
      <header className="rounded-2xl border bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-indigo-50 p-3 text-indigo-700"><FileSpreadsheet className="h-6 w-6" /></div>
          <div>
            <h1 className="text-xl font-bold">تجهيز المنتجات من كشف بيت الجملة</h1>
            <p className="mt-1 text-sm text-muted-foreground">ارفع كشف الأصناف والقالب؛ ستظهر الأصناف المتوفرة أولاً، ثم الأصناف التي رصيدها صفر أو أقل، مع إبقاء شيتات القالب الأخرى.</p>
          </div>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        <label className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 bg-white p-5 transition-colors hover:border-indigo-400 hover:bg-indigo-50/30">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-indigo-700" />١. ملف الأصناف والأسعار</span>
          <span className="mt-2 block text-xs text-muted-foreground">كشف بيت الجملة بصيغة Excel (.xlsx أو .xls)</span>
          <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">{source?.name ?? "اضغط لاختيار ملف الأصناف"}</span>
          <input type="file" accept=".xlsx,.xls" className="sr-only" onChange={event => { void loadSource(event.target.files?.[0]); event.currentTarget.value = "" }} />
        </label>
        <label className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 bg-white p-5 transition-colors hover:border-emerald-400 hover:bg-emerald-50/30">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-emerald-700" />٢. قالب المنتجات</span>
          <span className="mt-2 block text-xs text-muted-foreground">القالب الذي يحتوي شيت «المنتجات» وشيتات الفئات والوحدات</span>
          <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">{template?.name ?? "اضغط لاختيار ملف القالب"}</span>
          <input type="file" accept=".xlsx,.xls" className="sr-only" onChange={event => { void loadTemplate(event.target.files?.[0]); event.currentTarget.value = "" }} />
        </label>
      </section>

      {source && (
        <section className="space-y-4 rounded-2xl border bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold">الأصناف المطابقة للقالب</h2>
              <p className="mt-1 text-xs text-muted-foreground">المصدر: شيت «{source.sheetName}» · الاسم يُنقل كما هو دون تغيير.</p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-bold">
              <span className="rounded-xl bg-emerald-50 px-3 py-2 text-emerald-800">{inStockCount.toLocaleString("ar")} متوفر</span>
              <span className="rounded-xl bg-slate-100 px-3 py-2 text-slate-700">{outOfStockCount.toLocaleString("ar")} بلا مخزون</span>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {([
              ["name", "عمود اسم الصنف", true],
              ["quantity", "عمود الرصيد", true],
              ["salePrice", "سعر البيع", false],
            ] as const).map(([key, label, required]) => (
              <label key={key} className="text-xs font-medium text-slate-700">
                {label}{required && <span className="text-red-600"> *</span>}
                <select value={source.columns[key]} onChange={event => changeSourceColumn(key, event.target.value)}
                  className="mt-1.5 w-full rounded-lg border bg-slate-50 px-2 py-2">
                  {source.headers.map((header, index) => <option key={`${index}:${header}`} value={index}>{header || `عمود ${index + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
          {template && <p className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs leading-5 text-blue-900">
            سيتم تعبئة الاسم وسعر البيع والرصيد فقط؛ باقي أعمدة القالب تبقى فارغة. الأصناف التي رصيدها أكبر من صفر تأتي أولاً، ثم الأصناف التي بلا مخزون. {missingPriceCount > 0 && `استُبعد ${missingPriceCount.toLocaleString("ar")} صنفاً لعدم وجود سعر بيع.`}
          </p>}
          {products.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[560px] text-sm">
                <thead><tr className="bg-slate-50 text-xs"><th className="px-3 py-2 text-right">الصنف</th><th className="px-3 py-2 text-right">الرصيد</th><th className="px-3 py-2 text-right">سعر البيع</th></tr></thead>
                <tbody>{products.slice(0, 8).map((product, index) => <tr key={`${product.name}:${index}`} className="border-t">
                  <td className="px-3 py-2">{product.name}</td><td className="px-3 py-2 font-mono">{formatNumber(product.quantity)}</td><td className="px-3 py-2 font-mono">{formatNumber(product.salePrice)}</td>
                </tr>)}</tbody>
              </table>
              {products.length > 8 && <p className="border-t bg-slate-50 px-3 py-2 text-center text-xs text-muted-foreground">معاينة أول ٨ أصناف من أصل {products.length.toLocaleString("ar")}.</p>}
            </div>
          )}
        </section>
      )}

      {template && <p className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-900">
        القالب جاهز: «{template.name}» · سيتم تحديث شيت «{template.sheetName}» فقط، مع الإبقاء على شيتات الوحدات والفئات وتصنيفات المتجر.
      </p>}

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {success && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><Check className="h-4 w-4" />{success}</div>}

      <button type="button" onClick={downloadProducts} disabled={!source || !template}
        className="inline-flex items-center gap-2 rounded-xl bg-indigo-700 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-40">
        <Download className="h-4 w-4" />تنزيل ملف المنتجات المطابق للقالب
      </button>
    </main>
  )
}
