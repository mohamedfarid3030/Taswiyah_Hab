"use client"

import { useMemo, useState } from "react"
import * as XLSX from "xlsx"
import { ArrowLeftRight, Upload } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog"

type ProductFile = {
  fileName: string
  sheetName: string
  productNames: string[]
}

type FileSide = "first" | "second"

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
}

function normalizeProductName(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLocaleLowerCase()
    .trim()
    .replace(/\s+/g, " ")
}

const PRODUCT_NAME_HEADERS = new Set(
  ["اسم المنتج", "اسم الصنف", "إسم الصنف", "الصنف"].map(normalizeHeader),
)

async function readProductFile(file: File): Promise<ProductFile> {
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false })
  for (const sheetName of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
      header: 1,
      defval: "",
      raw: true,
    })
    const headerRow = rows.slice(0, 40).findIndex(row =>
      row.some(cell => PRODUCT_NAME_HEADERS.has(normalizeHeader(cell)))
    )
    if (headerRow < 0) continue

    const nameColumn = rows[headerRow].findIndex(cell =>
      PRODUCT_NAME_HEADERS.has(normalizeHeader(cell))
    )
    const names = new Map<string, string>()
    for (const row of rows.slice(headerRow + 1)) {
      const name = String(row[nameColumn] ?? "").trim()
      const key = normalizeProductName(name)
      if (key && !names.has(key)) names.set(key, name)
    }
    if (names.size === 0) {
      throw new Error(`لم أجد أسماء منتجات في شيت «${sheetName}».`)
    }
    return { fileName: file.name, sheetName, productNames: [...names.values()] }
  }
  throw new Error("لم أجد عمود اسم المنتج أو اسم الصنف في أي شيت من الملف.")
}

function ProductNameList({
  title,
  fileName,
  names,
}: {
  title: string
  fileName: string
  names: string[]
}) {
  return (
    <section className="space-y-2 rounded-xl border bg-white p-4">
      <div>
        <h3 className="font-bold">{title} ({names.length.toLocaleString("ar")})</h3>
        <p className="mt-1 break-all text-xs text-muted-foreground">{fileName}</p>
      </div>
      {names.length > 0 ? (
        <ol className="max-h-96 list-inside list-decimal space-y-1 overflow-y-auto rounded-lg bg-slate-50 p-3 text-sm">
          {names.map(name => <li key={normalizeProductName(name)} className="py-1">{name}</li>)}
        </ol>
      ) : (
        <p className="rounded-lg bg-emerald-50 p-3 text-center text-sm text-emerald-800">
          لا توجد منتجات إضافية؛ جميع الأسماء موجودة في الملفين.
        </p>
      )}
    </section>
  )
}

export function ProductComparisonTool() {
  const [firstFile, setFirstFile] = useState<ProductFile | null>(null)
  const [secondFile, setSecondFile] = useState<ProductFile | null>(null)
  const [firstError, setFirstError] = useState("")
  const [secondError, setSecondError] = useState("")
  const [loadingSide, setLoadingSide] = useState<FileSide | null>(null)
  const [isComparisonOpen, setIsComparisonOpen] = useState(false)

  const comparison = useMemo(() => {
    if (!firstFile || !secondFile) return null
    const firstNames = new Map(firstFile.productNames.map(name => [normalizeProductName(name), name]))
    const secondNames = new Map(secondFile.productNames.map(name => [normalizeProductName(name), name]))
    const onlyInFirst = [...firstNames]
      .filter(([key]) => !secondNames.has(key))
      .map(([, name]) => name)
      .sort((left, right) => left.localeCompare(right, "ar"))
    const onlyInSecond = [...secondNames]
      .filter(([key]) => !firstNames.has(key))
      .map(([, name]) => name)
      .sort((left, right) => left.localeCompare(right, "ar"))

    return {
      onlyInFirst,
      onlyInSecond,
      matchedCount: [...firstNames.keys()].filter(key => secondNames.has(key)).length,
    }
  }, [firstFile, secondFile])

  const loadFile = async (side: FileSide, file?: File) => {
    if (!file) return
    setLoadingSide(side)
    setIsComparisonOpen(false)
    if (side === "first") {
      setFirstFile(null)
      setFirstError("")
    } else {
      setSecondFile(null)
      setSecondError("")
    }

    try {
      const parsed = await readProductFile(file)
      if (side === "first") {
        setFirstFile(parsed)
        if (secondFile) setIsComparisonOpen(true)
      } else {
        setSecondFile(parsed)
        if (firstFile) setIsComparisonOpen(true)
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "تعذرت قراءة ملف المنتجات."
      if (side === "first") setFirstError(message)
      else setSecondError(message)
    } finally {
      setLoadingSide(null)
    }
  }

  const fileInput = (side: FileSide, title: string, value: ProductFile | null, error: string) => (
    <label className="cursor-pointer rounded-2xl border-2 border-dashed border-sky-300 bg-white p-5 transition-colors hover:border-sky-500 hover:bg-sky-50/30">
      <span className="flex items-center gap-2 font-semibold">
        <Upload className="h-4 w-4 text-sky-700" />{title}
      </span>
      <span className="mt-2 block text-xs text-muted-foreground">
        ارفع ملف Excel يحتوي على عمود «اسم المنتج» أو «اسم الصنف».
      </span>
      <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">
        {value?.fileName ?? "اضغط لاختيار ملف المنتجات"}
      </span>
      <input
        type="file"
        accept=".xlsx,.xls,.xlsm"
        disabled={loadingSide !== null}
        className="sr-only"
        onChange={event => {
          void loadFile(side, event.currentTarget.files?.[0])
          event.currentTarget.value = ""
        }}
      />
      {value && <span className="mt-2 block text-xs text-emerald-700">
        تمت قراءة {value.productNames.length.toLocaleString("ar")} اسماً من شيت «{value.sheetName}».
      </span>}
      {error && <span role="alert" className="mt-2 block text-xs text-red-700">{error}</span>}
    </label>
  )

  return (
    <main dir="rtl" className="min-h-full bg-slate-50 p-5 text-slate-900 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="rounded-2xl border bg-white p-5 shadow-sm">
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <ArrowLeftRight className="h-5 w-5 text-sky-700" />
            مقارنة المنتجات
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            ارفع الملفين لمقارنة أسماء المنتجات. تعرض الأداة المنتجات الموجودة في ملف واحد فقط؛ تتم المطابقة بعد توحيد التشكيل وأشكال الألف والمسافات، وتُحسب الأسماء المكررة مرة واحدة.
          </p>
        </header>

        <section className="grid gap-4 md:grid-cols-2">
          {fileInput("first", "الملف الأول — المنتجات الحالية", firstFile, firstError)}
          {fileInput("second", "الملف الثاني — المنتجات المعروضة", secondFile, secondError)}
        </section>

        {loadingSide && <p role="status" className="text-center text-sm text-muted-foreground">
          جارٍ قراءة الملف...
        </p>}

        {comparison && firstFile && secondFile && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border bg-white p-4 text-center">
                <p className="text-xs text-muted-foreground">أسماء الملف الأول</p>
                <p className="mt-1 text-xl font-bold">{firstFile.productNames.length.toLocaleString("ar")}</p>
              </div>
              <div className="rounded-xl border bg-white p-4 text-center">
                <p className="text-xs text-muted-foreground">أسماء متطابقة</p>
                <p className="mt-1 text-xl font-bold text-emerald-700">{comparison.matchedCount.toLocaleString("ar")}</p>
              </div>
              <div className="rounded-xl border bg-white p-4 text-center">
                <p className="text-xs text-muted-foreground">أسماء الملف الثاني</p>
                <p className="mt-1 text-xl font-bold">{secondFile.productNames.length.toLocaleString("ar")}</p>
              </div>
            </div>
            <div className="text-center">
              <button type="button" onClick={() => setIsComparisonOpen(true)}
                className="rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800">
                عرض الفروقات
              </button>
            </div>
            <Dialog open={isComparisonOpen} onOpenChange={setIsComparisonOpen}>
              <DialogContent dir="rtl" className="max-w-6xl">
                <DialogHeader className="text-right sm:text-right">
                  <DialogTitle>الفروقات بين ملفي المنتجات</DialogTitle>
                  <DialogDescription>
                    {comparison.matchedCount.toLocaleString("ar")} اسماً متطابقاً؛ تظهر أدناه المنتجات الموجودة في ملف واحد فقط.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 lg:grid-cols-2">
                  <ProductNameList
                    title="موجودة فقط في الملف الأول"
                    fileName={firstFile.fileName}
                    names={comparison.onlyInFirst}
                  />
                  <ProductNameList
                    title="موجودة فقط في الملف الثاني"
                    fileName={secondFile.fileName}
                    names={comparison.onlyInSecond}
                  />
                </div>
              </DialogContent>
            </Dialog>
          </>
        )}
      </div>
    </main>
  )
}
