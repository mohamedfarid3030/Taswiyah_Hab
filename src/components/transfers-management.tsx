"use client"

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react"
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, FileSpreadsheet, MessageSquare, Printer, RefreshCw, Search, Trash2, Upload, X } from "lucide-react"
import * as XLSX from "xlsx"
import { appendTransferData, loadTransferData, replaceTransferData, type TransferLoadProgress } from "../lib/transfer-storage"
import {
  EMPTY_TRANSFER_DATA,
  canonicalTransferDedupeKey,
  canonicalTransferReferenceKey,
  createTransferNameSearchMatcher,
  createTransferSearchMatcher,
  getTransferMonth,
  parseTransferRows,
  readTransferFile,
  type TransferColumns,
  type TransferData,
  type TransferImport,
  type TransferRecord,
  type TransferSheet,
  type TransferSource,
} from "../lib/transfers"
import { formatMonthKey } from "../lib/table-view"
import { TASWIYAH_LOGO_PATH } from "../lib/report-branding"
import { useGlobalLoading } from "./global-loading"

const SOURCES: Array<{ value: TransferSource; label: string }> = [
  { value: "bank", label: "كشف البنك" },
  { value: "wallet", label: "محفظة بال بي" },
  { value: "platform", label: "منصة بال بي" },
]

const COLUMN_OPTIONS: Array<{ key: keyof TransferColumns; label: string; required?: boolean }> = [
  { key: "date", label: "التاريخ", required: true },
  { key: "reference", label: "الرقم المرجعي" },
  { key: "name", label: "الاسم" },
  { key: "amount", label: "المبلغ" },
  { key: "debit", label: "مبلغ الصادر / المدفوع" },
  { key: "credit", label: "مبلغ الوارد / المستلم" },
  { key: "direction", label: "نوع الحركة" },
  { key: "details", label: "التفاصيل / الإيضاحات" },
  { key: "currency", label: "العملة" },
]

const PAGE_SIZE = 10
const DEFAULT_FILTERS = {
  search: "",
  nameSearch: "",
  secondNameSearch: "",
  matchOtherScript: false,
  source: "all" as TransferSource | "all",
  direction: "all" as TransferRecord["direction"] | "all",
  account: "all",
  sort: "date-asc" as "date-asc" | "date-desc" | "amount-asc" | "amount-desc",
  month: "all",
  dateFrom: "",
  dateTo: "",
  category: "all",
  minimum: "",
  maximum: "",
}

type TransferFilters = typeof DEFAULT_FILTERS
type ReviewDecision = "approve" | "reject"
type TransferReviewItem = {
  kind: "duplicate" | "mismatch"
  rowNumber: number
  record: TransferRecord
  matchedRecord: TransferRecord
  matchedRowNumber: number | null
  key: string
}
type TransferFileDraft = {
  file: File
  sheet: TransferSheet
  columns: TransferColumns
}
type TransferUpdateDiff = {
  before: TransferRecord[]
  after: TransferRecord[]
  added: TransferRecord[]
  removed: TransferRecord[]
}

function transferRecordSignature(record: TransferRecord) {
  return JSON.stringify([
    record.date,
    record.reference.trim(),
    record.name.trim(),
    record.details.trim(),
    record.currency.trim(),
    record.amount,
    record.direction,
  ])
}

function compareTransferRecords(before: TransferRecord[], after: TransferRecord[]) {
  const unmatched = new Map<string, TransferRecord[]>()
  for (const record of before) {
    const signature = transferRecordSignature(record)
    unmatched.set(signature, [...(unmatched.get(signature) ?? []), record])
  }
  const added: TransferRecord[] = []
  for (const record of after) {
    const signature = transferRecordSignature(record)
    const matches = unmatched.get(signature)
    if (matches?.length) {
      matches.pop()
      if (!matches.length) unmatched.delete(signature)
    } else {
      added.push(record)
    }
  }
  return {
    added,
    removed: [...unmatched.values()].flat(),
  }
}

function inputClass() {
  return "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100"
}

function labelClass() {
  return "block space-y-1.5 text-xs font-semibold text-slate-700"
}

function formatAmount(value: number) {
  return new Intl.NumberFormat("ar", { maximumFractionDigits: 2 }).format(value)
}

function formatCurrencyTotals(values: Map<string, number>) {
  if (values.size === 0) return formatAmount(0)
  return [...values.entries()]
    .sort(([left], [right]) => left.localeCompare(right, "ar"))
    .map(([currency, amount]) => `${formatAmount(amount)} ${currency || "عملة غير محددة"}`)
    .join(" · ")
}

function sumCurrencies(records: TransferRecord[], direction: TransferRecord["direction"]) {
  const totals = new Map<string, number>()
  for (const record of records) {
    if (record.direction !== direction) continue
    const currency = record.currency || "غير محددة"
    totals.set(currency, (totals.get(currency) ?? 0) + record.amount)
  }
  return totals
}

function sumAllCurrencies(records: TransferRecord[]) {
  const totals = new Map<string, number>()
  for (const record of records) {
    const currency = record.currency || "غير محددة"
    totals.set(currency, (totals.get(currency) ?? 0) + record.amount)
  }
  return totals
}

function sourceLabel(source: TransferSource) {
  return SOURCES.find(item => item.value === source)?.label ?? source
}

function transferAccountLabel(record: Pick<TransferRecord, "accountName" | "currency" | "source">) {
  const account = record.accountName || sourceLabel(record.source)
  return record.currency ? `${account} - ${record.currency}` : account
}

function amountValue(value: string) {
  let normalized = value
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[₪$€£٬]/g, "")
    .replace(/(?:شيكل|شواكل|nis|ils|usd|eur|jod|دولار|يورو|دينار)/gi, "")
    .replace(/\s/g, "")
    .trim()
  if (!normalized) return null
  if (normalized.includes(",") && normalized.includes(".")) {
    normalized = normalized.lastIndexOf(",") > normalized.lastIndexOf(".")
      ? normalized.replace(/\./g, "").replace(",", ".")
      : normalized.replace(/,/g, "")
  } else if (normalized.includes(",")) {
    normalized = /,\d{1,2}$/.test(normalized) ? normalized.replace(",", ".") : normalized.replace(/,/g, "")
  }
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

export function TransfersManagement({ username }: { username: string }) {
  const normalizedUsername = username.normalize("NFKC").trim().toLocaleLowerCase("en-US")
  const storageKey = `transfers_ledger:${normalizedUsername}`
  const [data, setData] = useState<TransferData>(EMPTY_TRANSFER_DATA)
  const dataRef = useRef<TransferData>(EMPTY_TRANSFER_DATA)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadProgress, setLoadProgress] = useState<TransferLoadProgress>({
    loadedRecords: 0,
    loadedChunks: 0,
    totalChunks: 0,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [source, setSource] = useState<TransferSource>("bank")
  const [importMode, setImportMode] = useState<"append" | "replace">("append")
  const [institutionName, setInstitutionName] = useState("بنك فلسطين")
  const [accountType, setAccountType] = useState("جاري")
  const [importCurrency, setImportCurrency] = useState("شيكل")
  const [fileDrafts, setFileDrafts] = useState<TransferFileDraft[]>([])
  const [replaceFrom, setReplaceFrom] = useState("")
  const [replaceTo, setReplaceTo] = useState("")
  const [reviewDecisions, setReviewDecisions] = useState<Record<string, ReviewDecision>>({})
  const [search, setSearch] = useState("")
  const [nameSearch, setNameSearch] = useState("")
  const [secondNameSearch, setSecondNameSearch] = useState("")
  const [matchOtherScript, setMatchOtherScript] = useState(false)
  const [sourceFilter, setSourceFilter] = useState<TransferSource | "all">("all")
  const [directionFilter, setDirectionFilter] = useState<TransferRecord["direction"] | "all">("all")
  const [accountFilter, setAccountFilter] = useState("all")
  const [categoryFilter, setCategoryFilter] = useState("all")
  const [newCategory, setNewCategory] = useState("")
  const [sortOrder, setSortOrder] = useState<"date-asc" | "date-desc" | "amount-asc" | "amount-desc">("date-asc")
  const [monthFilter, setMonthFilter] = useState("all")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [minimum, setMinimum] = useState("")
  const [maximum, setMaximum] = useState("")
  const [periodFrom, setPeriodFrom] = useState("")
  const [periodTo, setPeriodTo] = useState("")
  const [page, setPage] = useState(0)
  const [printRows, setPrintRows] = useState<TransferRecord[] | null>(null)
  const [appliedFilters, setAppliedFilters] = useState<TransferFilters>(DEFAULT_FILTERS)
  const [filteredRecords, setFilteredRecords] = useState<TransferRecord[]>([])
  const [searching, setSearching] = useState(false)
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set())
  const [bulkCategory, setBulkCategory] = useState("صنف آخر")
  const [noteRecord, setNoteRecord] = useState<TransferRecord | null>(null)
  const [noteName, setNoteName] = useState("")
  const [noteDate, setNoteDate] = useState("")
  const [noteText, setNoteText] = useState("")

  const loadProgressPercent = loadProgress.totalChunks
    ? Math.round((loadProgress.loadedChunks / loadProgress.totalChunks) * 100)
    : undefined
  useGlobalLoading(
    loading,
    "جاري تحميل سجل الحوالات",
    `تم تحميل ${loadProgress.loadedRecords.toLocaleString("ar")} حوالة`,
    loadProgressPercent,
  )
  useGlobalLoading(busy, "جاري معالجة ملف الحوالات...")

  useEffect(() => {
    if (!printRows) return
    const beforePrint = () => document.body.classList.add("transfer-printing")
    const afterPrint = () => {
      document.body.classList.remove("transfer-printing")
      setPrintRows(null)
    }
    window.addEventListener("beforeprint", beforePrint)
    window.addEventListener("afterprint", afterPrint)
    const timer = window.setTimeout(() => window.print(), 0)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("beforeprint", beforePrint)
      window.removeEventListener("afterprint", afterPrint)
      document.body.classList.remove("transfer-printing")
    }
  }, [printRows])

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadProgress({ loadedRecords: 0, loadedChunks: 0, totalChunks: 0 })
    setLoadedKey(null)
    setData(EMPTY_TRANSFER_DATA)
    dataRef.current = EMPTY_TRANSFER_DATA
    setError("")
    setNotice("")
    const load = async () => {
      try {
        const { data: stored, warning } = await loadTransferData(storageKey, progress => {
          if (active) setLoadProgress(progress)
        })
        if (!Array.isArray(stored.records) || !Array.isArray(stored.imports)) {
          throw new Error("بيانات الحوالات المحفوظة غير صالحة.")
        }
        if (active) {
          dataRef.current = stored
          setData(stored)
          setNotice(warning ?? "")
          setLoadedKey(storageKey)
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? `تعذر تحميل بيانات الحوالات: ${cause.message}` : "تعذر تحميل بيانات الحوالات.")
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [storageKey])

  const monthOptions = useMemo(() => {
    const months = new Set(data.records.map(getTransferMonth).filter((month): month is string => !!month))
    return [...months].sort()
  }, [data.records])

  useEffect(() => {
    let active = true
    let offset = 0
    const matches: TransferRecord[] = []
    const queryMatches = createTransferSearchMatcher(appliedFilters.search, appliedFilters.matchOtherScript)
    const firstNameMatches = createTransferNameSearchMatcher(appliedFilters.nameSearch, appliedFilters.matchOtherScript)
    const secondNameMatches = createTransferNameSearchMatcher(appliedFilters.secondNameSearch, appliedFilters.matchOtherScript)
    const minimumAmount = amountValue(appliedFilters.minimum)
    const maximumAmount = amountValue(appliedFilters.maximum)
    setSearching(true)

    const processBatch = () => {
      if (!active) return
      const end = Math.min(offset + 2500, data.records.length)
      for (; offset < end; offset++) {
        const record = data.records[offset]
        if (appliedFilters.source !== "all" && record.source !== appliedFilters.source) continue
        if (appliedFilters.direction !== "all" && record.direction !== appliedFilters.direction) continue
        if (appliedFilters.account !== "all" && transferAccountLabel(record) !== appliedFilters.account) continue
        if (appliedFilters.category === "__uncategorized__" && record.category) continue
        if (appliedFilters.category !== "all" && appliedFilters.category !== "__uncategorized__" && record.category !== appliedFilters.category) continue
        if (appliedFilters.month !== "all" && getTransferMonth(record) !== appliedFilters.month) continue
        if (appliedFilters.dateFrom && record.date < appliedFilters.dateFrom) continue
        if (appliedFilters.dateTo && record.date > appliedFilters.dateTo) continue
        if (minimumAmount !== null && record.amount < minimumAmount) continue
        if (maximumAmount !== null && record.amount > maximumAmount) continue
        if (!queryMatches(record)) continue
        if (appliedFilters.nameSearch || appliedFilters.secondNameSearch) {
          const matchesFirstName = !!appliedFilters.nameSearch && firstNameMatches(record)
          const matchesSecondName = !!appliedFilters.secondNameSearch && secondNameMatches(record)
          if (!matchesFirstName && !matchesSecondName) continue
        }
        matches.push(record)
      }
      if (offset < data.records.length) {
        window.setTimeout(processBatch, 0)
        return
      }
      matches.sort((left, right) => {
        if (appliedFilters.sort === "amount-asc") return left.amount - right.amount || left.date.localeCompare(right.date)
        if (appliedFilters.sort === "amount-desc") return right.amount - left.amount || left.date.localeCompare(right.date)
        if (appliedFilters.sort === "date-desc") return right.date.localeCompare(left.date) || left.id.localeCompare(right.id)
        return left.date.localeCompare(right.date) || left.id.localeCompare(right.id)
      })
      setFilteredRecords(matches)
      setSearching(false)
    }

    processBatch()
    return () => { active = false }
  }, [appliedFilters, data.records])

  const pageCount = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE))
  const visibleRecords = filteredRecords.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const totals = useMemo(() => {
    const result = {
      count: 0,
      incomingCount: 0,
      outgoingCount: 0,
      incomingAmounts: new Map<string, number>(),
      outgoingAmounts: new Map<string, number>(),
    }
    for (const record of data.records) {
      result.count++
      const amounts = record.direction === "incoming" ? result.incomingAmounts : result.outgoingAmounts
      if (record.direction === "incoming") result.incomingCount++
      else result.outgoingCount++
      const currency = record.currency || "غير محددة"
      amounts.set(currency, (amounts.get(currency) ?? 0) + record.amount)
    }
    return result
  }, [data.records])

  const perSource = useMemo(() => SOURCES.map(item => {
    const records = data.records.filter(record => record.source === item.value)
    return {
      ...item,
      count: records.length,
      incoming: sumCurrencies(records, "incoming"),
      outgoing: sumCurrencies(records, "outgoing"),
    }
  }), [data.records])
  const accountOptions = useMemo(
    () => [...new Set(data.records.map(transferAccountLabel))].sort((a, b) => a.localeCompare(b, "ar")),
    [data.records],
  )
  const categories = useMemo(
    () => [...new Set([
      "صنف آخر",
      ...(data.categories ?? []),
      ...data.records.map(record => record.category).filter((category): category is string => !!category),
    ])].sort((left, right) => left.localeCompare(right, "ar")),
    [data.categories, data.records],
  )
  const periodRecords = useMemo(
    () => data.records.filter(record =>
      (!periodFrom || record.date >= periodFrom)
      && (!periodTo || record.date <= periodTo),
    ),
    [data.records, periodFrom, periodTo],
  )
  const periodSummary = useMemo(() => {
    const groups = new Map<string, TransferRecord[]>()
    const incoming = sumCurrencies(periodRecords, "incoming")
    const outgoing = sumCurrencies(periodRecords, "outgoing")
    const net = new Map<string, number>()
    for (const currency of new Set([...incoming.keys(), ...outgoing.keys()])) {
      net.set(currency, (incoming.get(currency) ?? 0) - (outgoing.get(currency) ?? 0))
    }
    for (const record of periodRecords) {
      const category = record.category || "__uncategorized__"
      const records = groups.get(category) ?? []
      records.push(record)
      groups.set(category, records)
    }
    return {
      count: periodRecords.length,
      incoming,
      outgoing,
      net,
      groups: [...groups.entries()].map(([category, records]) => {
        const incoming = sumCurrencies(records, "incoming")
        const outgoing = sumCurrencies(records, "outgoing")
        const net = new Map<string, number>()
        for (const currency of new Set([...incoming.keys(), ...outgoing.keys()])) {
          net.set(currency, (incoming.get(currency) ?? 0) - (outgoing.get(currency) ?? 0))
        }
        return { category, count: records.length, incoming, outgoing, net }
      }).sort((left, right) => left.category.localeCompare(right.category, "ar")),
    }
  }, [periodRecords])
  const accountName = [institutionName.trim(), accountType.trim()].filter(Boolean).join(" - ")

  const parsedPreview = useMemo(() => {
    if (!fileDrafts.length) return null
    const records: TransferRecord[] = []
    const recordRows: Array<{ record: TransferRecord; rowNumber: number }> = []
    const duplicates: Array<{ rowNumber: number; record: TransferRecord; matchedRecord: TransferRecord; matchedRowNumber: number | null }> = []
    const mismatches: Array<{ rowNumber: number; record: TransferRecord; matchedRecord: TransferRecord; matchedRowNumber: number | null }> = []
    const invalidRows: Array<{ rowNumber: number; values: unknown[]; reason: string }> = []
    const seenReferences = new Map<string, Array<{ record: TransferRecord; rowNumber: number }>>()
    let invalidCount = 0
    let rowOffset = 0

    for (const draft of fileDrafts) {
      if (draft.columns.date === null
        || (draft.columns.amount === null && draft.columns.debit === null && draft.columns.credit === null)) return null
      const parsed = parseTransferRows(draft.sheet.rows, draft.columns, source, accountName.trim(), importCurrency.trim())
      const globalRow = (rowNumber: number) => rowOffset + rowNumber
      for (const item of parsed.invalidRows) invalidRows.push({ ...item, rowNumber: globalRow(item.rowNumber) })
      invalidCount += parsed.invalidCount
      const rowByKey = new Map(parsed.recordRows.map(item => [item.record.dedupeKey, item.rowNumber]))
      const addParsedRecord = (record: TransferRecord, rowNumber: number) => {
        const referenceKey = record.reference ? canonicalTransferReferenceKey(record) : ""
        const previous = referenceKey
          ? seenReferences.get(referenceKey)?.find(item =>
            canonicalTransferDedupeKey(item.record) === canonicalTransferDedupeKey(record),
          )
          : undefined
        if (previous) {
          duplicates.push({
            rowNumber,
            record,
            matchedRecord: previous.record,
            matchedRowNumber: previous.rowNumber,
          })
          return
        }
        records.push(record)
        recordRows.push({ record, rowNumber })
        if (referenceKey) {
          const matchingReferences = seenReferences.get(referenceKey) ?? []
          matchingReferences.push({ record, rowNumber })
          seenReferences.set(referenceKey, matchingReferences)
        }
      }
      for (const item of parsed.recordRows) addParsedRecord(item.record, globalRow(item.rowNumber))
      for (const item of parsed.duplicates) {
        const rowNumber = globalRow(item.rowNumber)
        const matchedRowNumber = item.matchedRowNumber === null ? null : globalRow(item.matchedRowNumber)
        duplicates.push({ ...item, rowNumber, matchedRowNumber })
      }
      for (const item of parsed.mismatches) {
        const rowNumber = globalRow(item.rowNumber)
        const matchedRowNumber = item.matchedRowNumber === null ? null : globalRow(item.matchedRowNumber)
        mismatches.push({ ...item, rowNumber, matchedRowNumber })
      }
      rowOffset += draft.sheet.rows.length
    }

    return {
      records,
      recordRows,
      duplicates,
      mismatches,
      invalidRows,
      invalidCount,
      duplicateCount: duplicates.length,
    }
  }, [accountName, fileDrafts, importCurrency, source])

  const transferUpdateDiff = useMemo<TransferUpdateDiff | null>(() => {
    if (!parsedPreview || importMode !== "replace" || !replaceFrom || !replaceTo || replaceFrom > replaceTo) return null
    const normalize = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase("ar")
    const accountKey = normalize(accountName)
    const before = data.records.filter(record =>
      record.source === source
      && normalize(record.accountName ?? "") === accountKey
      && normalize(record.currency ?? "") === normalize(importCurrency)
      && record.date >= replaceFrom
      && record.date <= replaceTo,
    )
    const approvedMismatches = parsedPreview.mismatches
      .filter(item => reviewDecisions[`file-mismatch:${item.rowNumber}:${item.record.dedupeKey}`] === "approve")
      .map(item => item.record)
    const after = [...parsedPreview.records, ...approvedMismatches]
      .filter(record => record.date >= replaceFrom && record.date <= replaceTo)
    const { added, removed } = compareTransferRecords(before, after)
    return { before, after, added, removed }
  }, [accountName, data.records, importCurrency, importMode, parsedPreview, replaceFrom, replaceTo, reviewDecisions, source])

  const duplicateReview = useMemo<TransferReviewItem[]>(() => {
    if (!parsedPreview) return []
    const comparisonRecords = importMode === "replace"
      ? []
      : data.records
    const savedByKey = new Map(comparisonRecords
      .filter(record => !!record.reference)
      .map(record => [canonicalTransferDedupeKey(record), record]))
    const rowByKey = new Map(parsedPreview.recordRows.map(item => [item.record.dedupeKey, item.rowNumber]))
    const existing = parsedPreview.records.flatMap((record): TransferReviewItem[] => {
      if (!record.reference) return []
      const rowNumber = rowByKey.get(record.dedupeKey) ?? 0
      const exactMatch = savedByKey.get(canonicalTransferDedupeKey(record))
      return exactMatch ? [{
        kind: "duplicate" as const,
        rowNumber,
        record,
        matchedRecord: exactMatch,
        matchedRowNumber: null,
        key: `saved:${record.dedupeKey}`,
      }] : []
    })
    return [
      ...(importMode === "append" ? parsedPreview.duplicates.map((duplicate): TransferReviewItem => ({
          ...duplicate,
          kind: "duplicate" as const,
          key: `file:${duplicate.rowNumber}:${duplicate.record.dedupeKey}`,
        })) : []),
      ...parsedPreview.mismatches.map((mismatch): TransferReviewItem => ({
        ...mismatch,
        kind: "mismatch" as const,
        key: `file-mismatch:${mismatch.rowNumber}:${mismatch.record.dedupeKey}`,
      })),
      ...existing,
    ].sort((left, right) => left.rowNumber - right.rowNumber)
  }, [data.records, importMode, parsedPreview])
  const pendingReviewCount = duplicateReview.filter(item => !reviewDecisions[item.key]).length
  const setAllReviewDecisions = (decision: ReviewDecision) => {
    setReviewDecisions(current => ({
      ...current,
      ...Object.fromEntries(duplicateReview.map(item => [item.key, decision])),
    }))
  }
  const reviewByRowAndKey = useMemo(
    () => new Map(duplicateReview.map(item => [`${item.rowNumber}:${item.record.dedupeKey}`, item])),
    [duplicateReview],
  )
  const filtersDirty = JSON.stringify({
    search,
    nameSearch,
    secondNameSearch,
    matchOtherScript,
    source: sourceFilter,
    direction: directionFilter,
    account: accountFilter,
    sort: sortOrder,
    month: monthFilter,
    dateFrom,
    dateTo,
    category: categoryFilter,
    minimum,
    maximum,
  }) !== JSON.stringify(appliedFilters)

  const saveImport = async (
    newRecords: TransferRecord[],
    imported: TransferImport,
    successMessage: string,
  ) => {
    try {
      const { data: next, cleanupWarning } = await appendTransferData(storageKey, dataRef.current, newRecords, imported)
      dataRef.current = next
      setData(next)
      setNotice(cleanupWarning ? `${successMessage} ${cleanupWarning}` : successMessage)
      setError("")
      return true
    } catch (cause) {
      setError(cause instanceof Error
        ? `تعذر حفظ البيانات؛ لم يتم اعتماد التعديل: ${cause.message}`
        : "تعذر حفظ البيانات؛ لم يتم اعتماد التعديل.")
      return false
    }
  }

  const addCategory = async () => {
    const category = newCategory.normalize("NFKC").trim()
    if (!category) {
      setError("اكتب اسم الصنف أولاً.")
      return
    }
    if (category === "all" || category === "__uncategorized__") {
      setError("اختر اسماً مختلفاً عن خيارات التصفية المحجوزة.")
      return
    }
    if (categories.some(existing => existing.toLocaleLowerCase("ar") === category.toLocaleLowerCase("ar"))) {
      setError("هذا الصنف موجود بالفعل.")
      return
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const nextData = { ...dataRef.current, categories: [...categories, category] }
      const { cleanupWarning } = await replaceTransferData(storageKey, nextData)
      dataRef.current = nextData
      setData(nextData)
      setNewCategory("")
      setNotice(cleanupWarning ? `تم إنشاء الصنف. ${cleanupWarning}` : `تم إنشاء الصنف «${category}».`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر إنشاء الصنف: ${cause.message}` : "تعذر إنشاء الصنف.")
    } finally {
      setBusy(false)
    }
  }

  const updateRecordCategory = async (record: TransferRecord, category: string) => {
    if (busy || (record.category ?? "") === category) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const nextData = {
        ...dataRef.current,
        records: dataRef.current.records.map(item => item.id === record.id
          ? { ...item, category: category || undefined }
          : item),
      }
      const { cleanupWarning } = await replaceTransferData(storageKey, nextData)
      dataRef.current = nextData
      setData(nextData)
      setNotice(cleanupWarning ? `تم تحديث تصنيف الحركة. ${cleanupWarning}` : "تم تحديث تصنيف الحركة.")
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حفظ تصنيف الحركة: ${cause.message}` : "تعذر حفظ تصنيف الحركة.")
    } finally {
      setBusy(false)
    }
  }

  const openTransferNote = (record: TransferRecord) => {
    setNoteRecord(record)
    setNoteName(record.noteName ?? record.name)
    setNoteDate(record.noteDate ?? record.date)
    setNoteText(record.noteText ?? "")
  }

  const saveTransferNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!noteRecord || busy) return
    const savedName = noteName.trim()
    const savedText = noteText.trim()
    if (!savedName || !noteDate || !savedText) {
      setError("أدخل الاسم والتاريخ ونص الملاحظة قبل الحفظ.")
      return
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const nextData = {
        ...dataRef.current,
        records: dataRef.current.records.map(record => record.id === noteRecord.id
          ? { ...record, noteName: savedName, noteDate, noteText: savedText }
          : record),
      }
      const { cleanupWarning } = await replaceTransferData(storageKey, nextData)
      dataRef.current = nextData
      setData(nextData)
      setNoteRecord(null)
      setNotice(cleanupWarning ? `تم حفظ ملاحظة الحوالة. ${cleanupWarning}` : "تم حفظ ملاحظة الحوالة.")
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حفظ ملاحظة الحوالة: ${cause.message}` : "تعذر حفظ ملاحظة الحوالة.")
    } finally {
      setBusy(false)
    }
  }

  const toggleRecordSelection = (recordId: string) => {
    setSelectedRecordIds(current => {
      const next = new Set(current)
      if (next.has(recordId)) next.delete(recordId)
      else next.add(recordId)
      return next
    })
  }

  const togglePageSelection = (checked: boolean) => {
    setSelectedRecordIds(current => {
      const next = new Set(current)
      for (const record of visibleRecords) {
        if (checked) next.add(record.id)
        else next.delete(record.id)
      }
      return next
    })
  }

  const selectFilteredExceptOther = () => {
    setSelectedRecordIds(new Set(filteredRecords
      .filter(record => record.category !== "صنف آخر")
      .map(record => record.id)))
  }

  const applyCategoryToSelected = async () => {
    if (busy || !selectedRecordIds.size) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const nextData = {
        ...dataRef.current,
        records: dataRef.current.records.map(record => selectedRecordIds.has(record.id)
          ? { ...record, category: bulkCategory || undefined }
          : record),
      }
      const { cleanupWarning } = await replaceTransferData(storageKey, nextData)
      dataRef.current = nextData
      setData(nextData)
      const count = nextData.records.filter(record => selectedRecordIds.has(record.id)).length
      setSelectedRecordIds(new Set())
      setNotice(cleanupWarning
        ? `تم تصنيف ${count.toLocaleString("ar")} حوالة. ${cleanupWarning}`
        : `تم تصنيف ${count.toLocaleString("ar")} حوالة إلى «${bulkCategory}».`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر تصنيف الحوالات المحددة: ${cause.message}` : "تعذر تصنيف الحوالات المحددة.")
    } finally {
      setBusy(false)
    }
  }

  const deleteImport = async (item: TransferImport) => {
    if (busy) return
    const linkedCount = dataRef.current.records.filter(record => record.importId === item.id).length
    const legacyWarning = linkedCount === 0 && item.importedCount > 0
      ? "\nتنبيه: هذا الملف أُضيف قبل ربط الحركات بملفاتها، لذلك سيُحذف سجل الملف فقط ولن يمكن تحديد حركاته القديمة بأمان."
      : ""
    if (!window.confirm(`حذف الملف «${item.accountName || item.fileName}»؟ سيتم حذف ${linkedCount.toLocaleString("ar")} حوالة مرتبطة به.${legacyWarning}`)) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const next: TransferData = {
        records: dataRef.current.records.filter(record => record.importId !== item.id),
        imports: dataRef.current.imports.filter(imported => imported.id !== item.id),
        categories: dataRef.current.categories ?? [],
      }
      const { cleanupWarning } = await replaceTransferData(storageKey, next)
      dataRef.current = next
      setData(next)
      setPage(0)
      setNotice(cleanupWarning
        ? `تم حذف الملف والحركات المرتبطة. ${cleanupWarning}`
        : `تم حذف الملف والحركات المرتبطة (${linkedCount.toLocaleString("ar")}).`)
    } catch (cause) {
      setError(cause instanceof Error
        ? `تعذر حذف الملف؛ لم يتم اعتماد التعديل: ${cause.message}`
        : "تعذر حذف الملف؛ لم يتم اعتماد التعديل.")
    } finally {
      setBusy(false)
    }
  }

  const clearAllTransfers = async () => {
    if (busy) return
    const recordCount = dataRef.current.records.length
    const importCount = dataRef.current.imports.length
    if (!window.confirm(`تأكيد حذف جميع بيانات منصة الحوالات؟ سيتم حذف ${recordCount.toLocaleString("ar")} حوالة و${importCount.toLocaleString("ar")} ملف استيراد نهائياً.`)) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const { cleanupWarning } = await replaceTransferData(storageKey, EMPTY_TRANSFER_DATA)
      dataRef.current = EMPTY_TRANSFER_DATA
      setData(EMPTY_TRANSFER_DATA)
      setPage(0)
      setNotice(cleanupWarning
        ? `تم حذف جميع الحوالات وملفات الاستيراد. ${cleanupWarning}`
        : "تم حذف جميع الحوالات وملفات الاستيراد من المنصة.")
    } catch (cause) {
      setError(cause instanceof Error
        ? `تعذر حذف بيانات الحوالات؛ لم يتم اعتماد التعديل: ${cause.message}`
        : "تعذر حذف بيانات الحوالات؛ لم يتم اعتماد التعديل.")
    } finally {
      setBusy(false)
    }
  }

  const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = [...(event.target.files ?? [])]
    event.target.value = ""
    setFileDrafts([])
    setReviewDecisions({})
    setError("")
    setNotice("")
    if (!selected.length) return
    if (selected.length > 2) {
      setError("يمكن رفع ملفين كحد أقصى في العملية الواحدة.")
      return
    }
    setBusy(true)
    try {
      const loaded = await Promise.all(selected.map(async file => ({
        file,
        sheet: await readTransferFile(file),
      })))
      setFileDrafts(loaded.map(({ file, sheet: loadedSheet }) => ({
        file,
        sheet: loadedSheet,
        columns: loadedSheet.columns,
      })))
      const rowCount = loaded.reduce((count, item) => count + item.sheet.rows.length, 0)
      setNotice(`تمت قراءة ${loaded.length.toLocaleString("ar")} ملف/ملفات بإجمالي ${rowCount.toLocaleString("ar")} صفاً. راجع أعمدة كل ملف قبل الاعتماد.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت قراءة الملف.")
    } finally {
      setBusy(false)
    }
  }

  const importFile = async () => {
    if (!fileDrafts.length || !parsedPreview || loadedKey !== storageKey || busy) return
    if (!institutionName.trim() || !accountType.trim() || !importCurrency.trim()) {
      setError("أدخل اسم البنك أو المحفظة ونوع الحساب والعملة قبل الاستيراد.")
      return
    }
    if (pendingReviewCount > 0) {
      setError(`راجع كل الحركات المكررة أو غير المتطابقة واختر اعتماداً أو رفضاً لكل حركة قبل الاستيراد. المتبقي: ${pendingReviewCount.toLocaleString("ar")}.`)
      return
    }
    if (importMode === "replace") {
      if (!replaceFrom || !replaceTo || replaceFrom > replaceTo) {
        setError("حدد فترة صحيحة من تاريخ وإلى تاريخ قبل تحديث الكشف.")
        return
      }
      if (parsedPreview.invalidCount > 0) {
        setError(`لا يمكن استبدال الفترة مع وجود ${parsedPreview.invalidCount.toLocaleString("ar")} صفوف غير صالحة؛ صحح الأعمدة أو الملف أولاً حتى لا تُحذف حركات غير مقروءة.`)
        return
      }
      if (!transferUpdateDiff || !transferUpdateDiff.after.length) {
        setError("لا توجد حركات صالحة داخل الفترة المحددة في الملف الجديد؛ لم يتم تغيير السجل.")
        return
      }
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const newRecords: TransferRecord[] = []
      let rejectedCount = 0
      const rowByRecordKey = new Map(parsedPreview.recordRows.map(item => [item.record.dedupeKey, item.rowNumber]))
      const importId = typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `${Date.now()}`
      const recordsToImport = importMode === "replace"
        ? parsedPreview.records.filter(record => record.date >= replaceFrom && record.date <= replaceTo)
        : parsedPreview.records
      for (const record of recordsToImport) {
        const rowNumber = rowByRecordKey.get(record.dedupeKey) ?? 0
        const review = reviewByRowAndKey.get(`${rowNumber}:${record.dedupeKey}`)
        if (importMode === "append" && review && reviewDecisions[review.key] !== "approve") {
          rejectedCount++
          continue
        }
        newRecords.push({
          ...record,
          importId,
          accountName: accountName.trim(),
          currency: importCurrency.trim(),
          ...(importMode === "append" && review ? {
            id: typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `${Date.now()}-${record.id}`,
            dedupeKey: `${record.dedupeKey}:approved:${record.id}`,
          } : {}),
        })
      }
      for (const duplicate of importMode === "append" ? parsedPreview.duplicates : []) {
        const key = `file:${duplicate.rowNumber}:${duplicate.record.dedupeKey}`
        if (reviewDecisions[key] !== "approve") {
          rejectedCount++
          continue
        }
        newRecords.push({
          ...duplicate.record,
          importId,
          accountName: accountName.trim(),
          currency: importCurrency.trim(),
          id: typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `${Date.now()}-${duplicate.rowNumber}`,
          dedupeKey: `${duplicate.record.dedupeKey}:approved:${duplicate.rowNumber}`,
        })
      }
      for (const mismatch of parsedPreview.mismatches) {
        const key = `file-mismatch:${mismatch.rowNumber}:${mismatch.record.dedupeKey}`
        if (reviewDecisions[key] !== "approve") {
          rejectedCount++
          continue
        }
        if (importMode === "replace" && (mismatch.record.date < replaceFrom || mismatch.record.date > replaceTo)) continue
        newRecords.push({
          ...mismatch.record,
          importId,
          accountName: accountName.trim(),
          currency: importCurrency.trim(),
          id: typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : `${Date.now()}-${mismatch.rowNumber}`,
          dedupeKey: `${mismatch.record.dedupeKey}:approved:${mismatch.rowNumber}`,
        })
      }
      if (newRecords.length === 0) {
        throw new Error("لم تُضف أي حوالة؛ تم رفض جميع الحركات أو لم توجد بيانات صالحة.")
      }

      const importedAt = new Date().toISOString()
      const imported: TransferImport = {
        id: importId,
        source,
        accountName: accountName.trim(),
        currency: importCurrency.trim(),
        fileName: fileDrafts.map(draft => draft.file.name).join(" + "),
        importedAt,
        importedCount: newRecords.length,
        duplicateCount: rejectedCount,
      }
      if (importMode === "replace") {
        const accountKey = accountName.trim().normalize("NFKC").toLocaleLowerCase("ar")
        const previousRecords = dataRef.current.records.filter(record =>
          record.source === source
          && (record.accountName ?? "").normalize("NFKC").trim().toLocaleLowerCase("ar") === accountKey
          && (record.currency ?? "").normalize("NFKC").trim().toLocaleLowerCase("ar") === importCurrency.trim().normalize("NFKC").toLocaleLowerCase("ar")
          && record.date >= replaceFrom
          && record.date <= replaceTo,
        )
        const previousBySignature = new Map<string, TransferRecord[]>()
        for (const record of previousRecords) {
          const signature = transferRecordSignature(record)
          previousBySignature.set(signature, [...(previousBySignature.get(signature) ?? []), record])
        }
        const replacementRecords = newRecords.map(record => {
          const matches = previousBySignature.get(transferRecordSignature(record))
          const previous = matches?.shift()
          return previous ? {
            ...record,
            category: previous.category,
            noteName: previous.noteName,
            noteDate: previous.noteDate,
            noteText: previous.noteText,
          } : record
        })
        const nextRecords = [
          ...dataRef.current.records.filter(record =>
            !(record.source === source
              && (record.accountName ?? "").normalize("NFKC").trim().toLocaleLowerCase("ar") === accountKey
              && (record.currency ?? "").normalize("NFKC").trim().toLocaleLowerCase("ar") === importCurrency.trim().normalize("NFKC").toLocaleLowerCase("ar")
              && record.date >= replaceFrom
              && record.date <= replaceTo),
          ),
          ...replacementRecords,
        ]
        const remainingImports = dataRef.current.imports.flatMap(item => {
          const previouslyLinked = dataRef.current.records.some(record => record.importId === item.id)
          if (!previouslyLinked) return [item]
          const importedCount = nextRecords.filter(record => record.importId === item.id).length
          return importedCount ? [{ ...item, importedCount }] : []
        })
        const nextData = {
          records: nextRecords,
          imports: [imported, ...remainingImports],
          categories: dataRef.current.categories ?? [],
        }
        const { cleanupWarning } = await replaceTransferData(storageKey, nextData)
        dataRef.current = nextData
        setData(nextData)
        const diff = transferUpdateDiff
        const summary = diff && !diff.added.length && !diff.removed.length
          ? `الكشف مطابق تماماً: لم تتغير أي حركة ضمن ${replaceFrom} إلى ${replaceTo}. تم اعتماد الملف الجديد بدلاً من الكشف السابق.`
          : `تم تحديث الفترة ${replaceFrom} إلى ${replaceTo}: أضيفت ${diff?.added.length.toLocaleString("ar") ?? "٠"} حركة، وأزيلت ${diff?.removed.length.toLocaleString("ar") ?? "٠"} حركة.`
        setNotice(cleanupWarning ? `${summary} ${cleanupWarning}` : summary)
        setError("")
        setFileDrafts([])
        setReviewDecisions({})
        setPage(0)
        return
      }
      const successMessage = `تم استيراد ${newRecords.length.toLocaleString("ar")} حوالة.`
        + (rejectedCount ? ` تم رفض ${rejectedCount.toLocaleString("ar")} حركة بعد المراجعة.` : "")
        + (parsedPreview.invalidCount ? ` تعذر اعتماد ${parsedPreview.invalidCount.toLocaleString("ar")} صفاً غير مكتمل.` : "")
      if (await saveImport(newRecords, imported, successMessage)) {
        setFileDrafts([])
        setReviewDecisions({})
        setPage(0)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر استيراد الحوالات.")
    } finally {
      setBusy(false)
    }
  }

  const updateColumn = (draftIndex: number, key: keyof TransferColumns, value: string) => {
    setReviewDecisions({})
    setFileDrafts(current => current.map((draft, index) => index === draftIndex
      ? { ...draft, columns: { ...draft.columns, [key]: value === "" ? null : Number(value) } }
      : draft))
  }

  const exportReviewWorkbook = () => {
    if (!parsedPreview || (!duplicateReview.length && !parsedPreview.invalidRows.length)) return
    try {
      const workbook = XLSX.utils.book_new()
      if (duplicateReview.length) {
        const reviewRows = duplicateReview.map(item => [
          item.kind === "duplicate" ? "مكررة: تطابق المرجع والمبلغ" : "غير متطابقة: المرجع نفسه بمبلغ مختلف",
          item.rowNumber,
          reviewDecisions[item.key] === "approve" ? "اعتماد" : reviewDecisions[item.key] === "reject" ? "رفض" : "بانتظار القرار",
          item.record.reference,
          item.record.amount,
          item.record.currency,
          item.record.date,
          item.record.name,
          item.matchedRowNumber ?? "حركة محفوظة",
          item.matchedRecord.reference,
          item.matchedRecord.amount,
          item.matchedRecord.currency,
          item.matchedRecord.date,
          item.matchedRecord.name,
          accountName,
        ])
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
          ["الحالة", "صف الملف", "قرار المراجعة", "مرجع الحركة", "مبلغ الحركة", "العملة", "تاريخها", "اسمها", "الصف المطابق", "المرجع المطابق", "المبلغ المطابق", "عملة المطابق", "تاريخ المطابق", "اسم المطابق", "الحساب"],
          ...reviewRows,
        ]), "مراجعة الحركات")
      }
      if (parsedPreview.invalidRows.length) {
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
          ["رقم الصف", "سبب عدم الصلاحية", "بيانات الصف"],
          ...parsedPreview.invalidRows.map(item => [item.rowNumber, item.reason, item.values.map(value => String(value ?? "")).join(" | ")]),
        ]), "صفوف غير صالحة")
      }
      const fileBase = fileDrafts.map(draft => draft.file.name.replace(/\.[^.]+$/, "")).join("-") || "كشف-الحوالات"
      const safeName = fileBase.replace(/[\\/:*?"<>|]+/g, "-")
      XLSX.writeFile(workbook, `مراجعة-${safeName}.xlsx`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر تنزيل ملف المراجعة: ${cause.message}` : "تعذر تنزيل ملف المراجعة.")
    }
  }

  const resetFilters = () => {
    setSearch("")
    setNameSearch("")
    setSecondNameSearch("")
    setMatchOtherScript(false)
    setSourceFilter("all")
    setDirectionFilter("all")
    setAccountFilter("all")
    setCategoryFilter("all")
    setMonthFilter("all")
    setDateFrom("")
    setDateTo("")
    setMinimum("")
    setMaximum("")
    setSortOrder("date-asc")
    setAppliedFilters(DEFAULT_FILTERS)
    setPage(0)
  }

  const applyFilters = () => {
    setAppliedFilters({
      search,
      nameSearch,
      secondNameSearch,
      matchOtherScript,
      source: sourceFilter,
      direction: directionFilter,
      account: accountFilter,
      sort: sortOrder,
      month: monthFilter,
      dateFrom,
      dateTo,
      category: categoryFilter,
      minimum,
      maximum,
    })
    setPage(0)
  }

  const filterByCategory = (category: string) => {
    setCategoryFilter(category)
    setAppliedFilters(current => ({ ...current, category }))
    setPage(0)
  }

  const exportFilteredRecords = () => {
    if (!filteredRecords.length) return
    const workbook = XLSX.utils.book_new()
    const worksheet = XLSX.utils.json_to_sheet(filteredRecords.map(record => ({
      "التاريخ": record.date,
      "اسم الكشف": transferAccountLabel(record),
      "الاسم": record.name,
      "الرقم المرجعي": record.reference,
      "الاتجاه": record.direction === "incoming" ? "وارد" : "صادر",
      "المبلغ": record.amount,
      "العملة": record.currency,
      "الصنف": record.category || "غير مصنف",
      "التفاصيل": record.details,
    })))
    XLSX.utils.book_append_sheet(workbook, worksheet, "الحوالات المفلترة")
    XLSX.writeFile(workbook, `الحوالات-المفلترة-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  if (loading) {
    return null
  }

  if (loadedKey !== storageKey && error) {
    return <div role="alert" className="m-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">منصة الحوالات</h1>
          <p className="mt-1 text-sm text-slate-500">استيراد كشوف البنك والمحافظ، حفظها تراكميّاً، ومنع تكرار الحوالات.</p>
        </div>
        <div className="rounded-xl border border-cyan-100 bg-cyan-50 px-3 py-2 text-xs font-medium text-cyan-900">
          تُحفظ البيانات حسب حساب المستخدم
        </div>
      </header>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500">إجمالي الحوالات المحفوظة</div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{totals.count.toLocaleString("ar")}</div>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800"><ArrowDownLeft className="h-4 w-4" /> الوارد</div>
          <div className="mt-2 text-base font-bold text-emerald-950">{formatCurrencyTotals(totals.incomingAmounts)}</div>
          <div className="mt-1 text-xs text-emerald-800">{totals.incomingCount.toLocaleString("ar")} حوالة</div>
        </div>
        <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-800"><ArrowUpRight className="h-4 w-4" /> الصادر</div>
          <div className="mt-2 text-base font-bold text-rose-950">{formatCurrencyTotals(totals.outgoingAmounts)}</div>
          <div className="mt-1 text-xs text-rose-800">{totals.outgoingCount.toLocaleString("ar")} حوالة</div>
        </div>
        {perSource.map(item => (
          <div key={item.value} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-semibold text-slate-500">{item.label}</div>
            <div className="mt-2 text-xl font-bold text-slate-900">{item.count.toLocaleString("ar")}</div>
            <div className="mt-1 text-[11px] text-slate-500">وارد {formatCurrencyTotals(item.incoming)} · صادر {formatCurrencyTotals(item.outgoing)}</div>
          </div>
        ))}
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">ملخص الحوالات وتصنيفاتها</h2>
            <p className="mt-1 text-xs text-slate-500">المدين هو المبلغ المدفوع/الصادر، والدائن هو المبلغ المستلم/الوارد. الصافي = الدائن − المدين.</p>
          </div>
          <div className="grid w-full gap-3 sm:w-auto sm:grid-cols-2">
            <label className={labelClass()}><span>من تاريخ</span><input className={inputClass()} type="date" value={periodFrom} onChange={event => setPeriodFrom(event.target.value)} /></label>
            <label className={labelClass()}><span>إلى تاريخ</span><input className={inputClass()} type="date" value={periodTo} onChange={event => setPeriodTo(event.target.value)} /></label>
          </div>
        </div>
        {periodFrom && periodTo && periodFrom > periodTo ? (
          <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تاريخ البداية يجب أن يسبق تاريخ النهاية.</p>
        ) : <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold text-slate-500">عدد الحوالات بالفترة</div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{periodSummary.count.toLocaleString("ar")}</div>
            </div>
            <div className="rounded-xl border border-rose-100 bg-rose-50 p-4">
              <div className="text-xs font-semibold text-rose-800">إجمالي المدين (مدفوع / صادر)</div>
              <div className="mt-2 text-sm font-bold text-rose-950">{formatCurrencyTotals(periodSummary.outgoing)}</div>
            </div>
            <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4">
              <div className="text-xs font-semibold text-emerald-800">إجمالي الدائن (مستلم / وارد)</div>
              <div className="mt-2 text-sm font-bold text-emerald-950">{formatCurrencyTotals(periodSummary.incoming)}</div>
            </div>
            <div className="rounded-xl border border-cyan-100 bg-cyan-50 p-4">
              <div className="text-xs font-semibold text-cyan-800">الصافي (الدائن − المدين)</div>
              <div className="mt-2 text-sm font-bold text-cyan-950">{formatCurrencyTotals(periodSummary.net)}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className={`${labelClass()} min-w-56 flex-1`}>
              <span>إنشاء صنف جديد</span>
              <input className={inputClass()} value={newCategory} onChange={event => setNewCategory(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void addCategory() } }} placeholder="مثال: مبيعات بيت الجملة، شخصي" />
            </label>
            <button type="button" disabled={busy || !newCategory.trim()} onClick={() => void addCategory()} className="rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-900 disabled:opacity-50">إنشاء الصنف</button>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-bold text-slate-800">توزيع الفترة حسب الصنف — اضغط على صنف لعرض حركاته</h3>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {periodSummary.groups.map(group => {
                const isSelected = categoryFilter === group.category
                const label = group.category === "__uncategorized__" ? "غير مصنف" : group.category
                return <button key={group.category} type="button" onClick={() => filterByCategory(group.category)} className={`rounded-xl border p-3 text-right transition ${isSelected ? "border-cyan-500 bg-cyan-50 ring-2 ring-cyan-100" : "border-slate-200 bg-white hover:border-cyan-300"}`}>
                  <div className="flex items-center justify-between gap-2"><span className="font-bold text-slate-900">{label}</span><span className="text-xs text-slate-500">{group.count.toLocaleString("ar")} حركة</span></div>
                  <div className="mt-2 space-y-1 text-xs text-slate-600">
                    <p>مدين: <strong className="text-rose-800">{formatCurrencyTotals(group.outgoing)}</strong></p>
                    <p>دائن: <strong className="text-emerald-800">{formatCurrencyTotals(group.incoming)}</strong></p>
                    <p>الصافي: <strong className="text-cyan-900">{formatCurrencyTotals(group.net)}</strong></p>
                  </div>
                </button>
              })}
              {periodSummary.groups.length === 0 && <p className="text-sm text-slate-500">لا توجد حركات في الفترة المحددة.</p>}
            </div>
          </div>
        </>}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Upload className="h-5 w-5 text-cyan-700" />
          <h2 className="text-lg font-bold text-slate-900">رفع ومعالجة كشوف الحوالات</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className={labelClass()}>
            <span>نوع العملية</span>
            <select className={inputClass()} value={importMode} onChange={event => {
              setImportMode(event.target.value as "append" | "replace")
              setReviewDecisions({})
              setError("")
              setNotice("")
            }}>
              <option value="append">إضافة كشف جديد</option>
              <option value="replace">تحديث كشف ضمن فترة واستبداله</option>
            </select>
          </label>
          <label className={labelClass()}>
            <span>نوع المصدر</span>
            <select className={inputClass()} value={source} onChange={event => {
              const nextSource = event.target.value as TransferSource
              setSource(nextSource)
              setReviewDecisions({})
              setInstitutionName(nextSource === "bank" ? "بنك فلسطين" : nextSource === "wallet" ? "بال بي" : "جوال بي")
              setAccountType(nextSource === "bank" ? "جاري" : "محفظة")
            }}>
              {SOURCES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className={labelClass()}>
            <span>اسم البنك أو المحفظة</span>
            <input className={inputClass()} required list="transfer-institutions" value={institutionName} onChange={event => { setInstitutionName(event.target.value); setReviewDecisions({}) }} placeholder="اكتب اسم البنك أو المحفظة" />
            <datalist id="transfer-institutions">
              <option value="بنك فلسطين" />
              <option value="البنك الإسلامي الفلسطيني" />
              <option value="البنك العربي الإسلامي" />
              <option value="بنك القدس" />
              <option value="بال بي" />
              <option value="جوال بي" />
            </datalist>
          </label>
          <label className={labelClass()}>
            <span>نوع الحساب</span>
            <input className={inputClass()} required list="transfer-account-types" value={accountType} onChange={event => { setAccountType(event.target.value); setReviewDecisions({}) }} placeholder="جاري أو توفير" />
            <datalist id="transfer-account-types">
              <option value="جاري" />
              <option value="توفير" />
              <option value="محفظة" />
            </datalist>
          </label>
          <label className={labelClass()}>
            <span>عملة الحساب الذي سيُنشأ أو يُستخدم</span>
            <select className={inputClass()} required value={importCurrency} onChange={event => { setImportCurrency(event.target.value); setReviewDecisions({}) }}>
              <option value="شيكل">شيكل (ILS)</option>
              <option value="دولار">دولار (USD)</option>
              <option value="يورو">يورو (EUR)</option>
              <option value="دينار">دينار (JOD)</option>
            </select>
          </label>
          <label className={labelClass()}>
            <span>ملف أو ملفان Excel / CSV</span>
            <input className={inputClass()} type="file" multiple accept=".xlsx,.xls,.xlsm,.xlsb,.csv" onChange={event => void handleFiles(event)} />
          </label>
          {importMode === "replace" && <>
            <label className={labelClass()}>
              <span>استبدال من تاريخ</span>
              <input className={inputClass()} type="date" value={replaceFrom} onChange={event => setReplaceFrom(event.target.value)} />
            </label>
            <label className={labelClass()}>
              <span>استبدال إلى تاريخ</span>
              <input className={inputClass()} type="date" value={replaceTo} onChange={event => setReplaceTo(event.target.value)} />
            </label>
          </>}
        </div>
        <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-6 text-slate-700">
          اسم الحساب: <strong>{accountName || "—"} - {importCurrency}</strong>. لكل عملة حساب مستقل؛ اختيار الدولار أو اليورو لا يغيّر حركات حساب الشيكل.
          <br />
          نوع الحركة يُحدد تلقائياً: المبلغ المدفوع/الصادر = صادر، والمبلغ المستلم/الوارد = وارد.
        </p>
        {importMode === "replace" && <p className="mt-3 rounded-lg border border-cyan-100 bg-cyan-50 p-3 text-xs leading-6 text-cyan-950">
          سيتم تحديث حركات هذا المصدر والحساب فقط داخل الفترة المحددة. الحركات خارجها لا تتغير، ويجب أن تكون كل صفوف الملفات صالحة قبل الاستبدال.
        </p>}
        {busy && <div className="mt-4 flex items-center gap-2 text-sm text-cyan-800"><RefreshCw className="h-4 w-4 animate-spin" /> جارٍ معالجة ملف الحوالات...</div>}
        {fileDrafts.map((draft, draftIndex) => (
          <div key={`${draft.file.name}-${draft.file.lastModified}-${draftIndex}`} className="mt-5 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-800">{draftIndex + 1}. {draft.file.name} · {draft.sheet.rows.length.toLocaleString("ar")} صفاً</div>
              <div className="text-xs text-slate-500">راجع تعيين الأعمدة لهذا الملف، خصوصاً التاريخ والمبلغ والرقم المرجعي.</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {COLUMN_OPTIONS.filter(option => option.key !== "direction" || (draft.columns.debit === null && draft.columns.credit === null)).map(option => (
                <label key={option.key} className={labelClass()}>
                  <span>{option.label}{option.required ? " *" : ""}</span>
                  <select
                    className={inputClass()}
                    value={draft.columns[option.key] ?? ""}
                    onChange={event => updateColumn(draftIndex, option.key, event.target.value)}
                  >
                    <option value="">غير محدد</option>
                    {draft.sheet.headers.map((header, index) => <option key={`${index}-${header}`} value={index}>{header}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full min-w-[600px] text-right text-xs">
                <thead className="bg-slate-100 text-slate-600"><tr>{draft.sheet.headers.map((header, index) => <th key={`${header}-${index}`} className="px-3 py-2 font-semibold">{header}</th>)}</tr></thead>
                <tbody>{draft.sheet.rows.slice(0, 3).map((row, rowIndex) => (
                  <tr key={rowIndex} className="border-t border-slate-100">
                    {draft.sheet.headers.map((_, columnIndex) => <td key={columnIndex} className="max-w-64 truncate px-3 py-2">{String(row[columnIndex] ?? "")}</td>)}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        ))}
        {importMode === "replace" && transferUpdateDiff && (
          <div className="mt-5 space-y-3 rounded-xl border border-cyan-200 bg-cyan-50 p-4">
            <h3 className="text-sm font-bold text-cyan-950">مقارنة الكشف قبل الاستبدال</h3>
            {!transferUpdateDiff.after.length
              ? <p className="text-sm font-semibold text-amber-800">لا توجد حركات صالحة في الملف الجديد ضمن الفترة المحددة؛ لن يتم استبدال الفترة الفارغة لتجنب حذف الحركات بالخطأ.</p>
              : !transferUpdateDiff.added.length && !transferUpdateDiff.removed.length
              ? <p className="text-sm font-semibold text-emerald-800">لا يوجد اختلاف: الحركات في الكشف الجديد مطابقة للقيم المحفوظة ضمن الفترة.</p>
              : <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-emerald-200 bg-white p-3 text-sm text-emerald-900">
                  <strong>حركات زادت / أضيفت: {transferUpdateDiff.added.length.toLocaleString("ar")}</strong>
                  <div className="mt-1 text-xs">{formatCurrencyTotals(sumAllCurrencies(transferUpdateDiff.added))}</div>
                </div>
                <div className="rounded-lg border border-rose-200 bg-white p-3 text-sm text-rose-900">
                  <strong>حركات نقصت / أزيلت: {transferUpdateDiff.removed.length.toLocaleString("ar")}</strong>
                  <div className="mt-1 text-xs">{formatCurrencyTotals(sumAllCurrencies(transferUpdateDiff.removed))}</div>
                </div>
              </div>}
            {(transferUpdateDiff.added.length > 0 || transferUpdateDiff.removed.length > 0) && (
              <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full min-w-[720px] text-right text-xs">
                  <thead className="sticky top-0 bg-slate-100"><tr><th className="px-3 py-2">الفرق</th><th className="px-3 py-2">التاريخ</th><th className="px-3 py-2">الاسم / التفاصيل</th><th className="px-3 py-2">الرقم المرجعي</th><th className="px-3 py-2">الاتجاه</th><th className="px-3 py-2">المبلغ</th></tr></thead>
                  <tbody>{[
                    ...transferUpdateDiff.added.map(record => ({ record, status: "مضافة" })),
                    ...transferUpdateDiff.removed.map(record => ({ record, status: "مزالة" })),
                  ].map(({ record, status }, index) => (
                    <tr key={`${status}-${record.id}-${index}`} className="border-t border-slate-100">
                      <td className={`px-3 py-2 font-semibold ${status === "مضافة" ? "text-emerald-700" : "text-rose-700"}`}>{status}</td>
                      <td className="px-3 py-2">{record.date}</td>
                      <td className="px-3 py-2">{record.name || record.details || "—"}</td>
                      <td className="px-3 py-2">{record.reference || "—"}</td>
                      <td className="px-3 py-2">{record.direction === "incoming" ? "وارد" : "صادر"}</td>
                      <td className="px-3 py-2">{formatAmount(record.amount)} {record.currency}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {(transferUpdateDiff.added.length > 0 && transferUpdateDiff.removed.length > 0) && <p className="text-xs text-slate-600">إذا تغيّر مبلغ حركة لها الرقم المرجعي نفسه، تظهر الحركة القديمة ضمن المزالة والجديدة ضمن المضافة.</p>}
          </div>
        )}
        {parsedPreview && fileDrafts.length > 0 && (
          <div className="mt-5 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            {((importMode === "append" && duplicateReview.length > 0)
              || parsedPreview.invalidCount > 0
              || (importMode === "replace" && (parsedPreview.duplicates.length > 0 || parsedPreview.mismatches.length > 0))) && (
              <div className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                  <h3 className="text-sm font-bold text-amber-950">مراجعة الحركات قبل الاستيراد</h3>
                  <p className="mt-1 text-xs text-amber-900">
                    {importMode === "append"
                      ? `${duplicateReview.filter(item => item.kind === "duplicate").length.toLocaleString("ar")} تكرار مطابق`
                      : `${parsedPreview.duplicates.length.toLocaleString("ar")} مكررة مستبعدة تلقائياً · ${parsedPreview.mismatches.length.toLocaleString("ar")} ذات مرجع متكرر`}
                    {" · "}{parsedPreview.invalidCount.toLocaleString("ar")} صفوف غير صالحة
                    {parsedPreview.invalidCount ? " · تظهر جميع الصفوف غير الصالحة" : ""}
                  </p>
                  {duplicateReview.length > 0 && <p className="mt-1 text-xs font-semibold text-amber-950">التكرار يعني تطابق الرقم المرجعي والاسم الكامل والمبلغ معاً. ما عدا ذلك يُعامل كحركة جديدة. المتبقي للمراجعة: {pendingReviewCount.toLocaleString("ar")}.</p>}
                  </div>
                  <button type="button" onClick={exportReviewWorkbook} className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"><FileSpreadsheet className="h-4 w-4" />تنزيل ملف المراجعة Excel</button>
                </div>
                {duplicateReview.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-800">الحركات المطابقة للحركات الموجودة</h4>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => setAllReviewDecisions("approve")} className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 font-semibold text-emerald-800 hover:bg-emerald-100">اعتماد الكل وإضافة المكرر</button>
                        <button type="button" onClick={() => setAllReviewDecisions("reject")} className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 font-semibold text-rose-800 hover:bg-rose-100">رفض الكل وتجاهل المكرر</button>
                      </div>
                    </div>
                    <div className="max-h-64 space-y-2 overflow-auto">
                      {duplicateReview.map(item => {
                        const decision = reviewDecisions[item.key]
                        return <div key={item.key} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white p-3 text-xs">
                          <div className="space-y-1">
                            <p className="font-semibold text-slate-900">
                              {item.kind === "duplicate" ? "مكررة" : "مبلغ غير متطابق"} · صف {item.rowNumber.toLocaleString("ar")}: {item.record.name || item.record.details || "حركة بدون اسم"} · {item.record.date} · المرجع {item.record.reference || "—"} · {formatAmount(item.record.amount)} {item.record.currency}
                            </p>
                            <p className="text-slate-600">
                              مطابق لـ {item.matchedRowNumber === null
                                ? "حركة محفوظة مسبقاً"
                                : `الحركة في صف ${item.matchedRowNumber.toLocaleString("ar")} من نفس الملف`}
                              : {item.matchedRecord.name || item.matchedRecord.details || "بدون اسم"} · {item.matchedRecord.date} · المرجع {item.matchedRecord.reference || "—"} · {formatAmount(item.matchedRecord.amount)} {item.matchedRecord.currency}
                            </p>
                            <p className={`font-semibold ${decision === "approve" ? "text-emerald-700" : decision === "reject" ? "text-rose-700" : "text-amber-800"}`}>
                              {decision === "approve" ? "القرار: اعتماد" : decision === "reject" ? "القرار: رفض" : "بانتظار القرار"}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <button type="button" onClick={() => setReviewDecisions(current => ({ ...current, [item.key]: "approve" }))} className={`rounded-lg px-3 py-2 font-semibold ${decision === "approve" ? "bg-emerald-700 text-white" : "border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"}`}>اعتماد الحركة</button>
                            <button type="button" onClick={() => setReviewDecisions(current => ({ ...current, [item.key]: "reject" }))} className={`rounded-lg px-3 py-2 font-semibold ${decision === "reject" ? "bg-rose-700 text-white" : "border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"}`}>رفض الحركة</button>
                          </div>
                        </div>
                      })}
                    </div>
                  </div>
                )}
                {parsedPreview.invalidCount > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-bold text-slate-800">الصفوف غير الصالحة ({parsedPreview.invalidRows.length.toLocaleString("ar")})</h4>
                    <div className="max-h-64 overflow-auto rounded-lg border border-amber-200 bg-white">
                      <table className="w-full min-w-[560px] text-right text-xs">
                        <thead className="bg-slate-100 text-slate-700"><tr><th className="px-3 py-2">رقم الصف</th><th className="px-3 py-2">سبب الرفض</th><th className="px-3 py-2">بيانات الصف</th></tr></thead>
                        <tbody>{parsedPreview.invalidRows.map(item => (
                          <tr key={item.rowNumber} className="border-t">
                            <td className="px-3 py-2">{item.rowNumber.toLocaleString("ar")}</td>
                            <td className="px-3 py-2 text-rose-800">{item.reason}</td>
                            <td className="max-w-[32rem] truncate px-3 py-2" title={item.values.map(value => String(value ?? "")).join(" | ")}>{item.values.map(value => String(value ?? "")).filter(Boolean).join(" · ") || "—"}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              disabled={busy || pendingReviewCount > 0 || loadedKey !== storageKey
                || (importMode === "replace" && (!replaceFrom || !replaceTo || replaceFrom > replaceTo || !transferUpdateDiff?.after.length || parsedPreview.invalidCount > 0))}
              onClick={() => void importFile()}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileSpreadsheet className="h-4 w-4" /> {importMode === "replace" ? "اعتماد التحديث واستبدال الفترة" : "استيراد الحوالات ومنع التكرار"}
            </button>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">سجل الحوالات</h2>
            <p className="mt-1 text-xs text-slate-500">ابحث بكلمة أو أكثر من الاسم بأي ترتيب، بالعربية أو الإنجليزية.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || (!data.records.length && !data.imports.length)} onClick={() => void clearAllTransfers()} className="inline-flex items-center gap-2 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" />تنظيف وحذف الكل</button>
            <button type="button" onClick={resetFilters} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">مسح الفلاتر</button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className={labelClass()}>
            <span>البحث بالاسم الأول</span>
            <input className={inputClass()} value={nameSearch} onChange={event => setNameSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") applyFilters() }} placeholder="اكتب الاسم الأول بالعربية أو الإنجليزية" />
          </label>
          <label className={labelClass()}>
            <span>البحث باسم ثانٍ (اختياري)</span>
            <input className={inputClass()} value={secondNameSearch} onChange={event => setSecondNameSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") applyFilters() }} placeholder="اكتب اسمًا آخر لإظهار حوالاته أيضًا" />
          </label>
          <label className="flex items-center gap-2 self-end rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-700 lg:col-span-2">
            <input type="checkbox" checked={matchOtherScript} onChange={event => setMatchOtherScript(event.target.checked)} className="h-4 w-4 accent-cyan-800" />
            مطابقة الاسم بين العربية وكتابته الإنجليزية
            <span className="font-normal text-slate-500">عند التفعيل يبحث عن الاسم حتى لو اختلفت لغة كتابته في الكشف.</span>
          </label>
          <label className={`${labelClass()} sm:col-span-2`}>
            <span>بحث عام بالرقم المرجعي أو التاريخ أو المبلغ أو أي بيان</span>
            <div className="relative">
              <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className={`${inputClass()} pr-9`} value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") applyFilters() }} placeholder="ابحث في الرقم المرجعي أو تفاصيل الحوالة..." />
            </div>
            <span className="font-normal text-slate-500">الاسمان أعلاه بديلان: تظهر حوالات الاسم الأول أو الاسم الثاني.</span>
          </label>
          <label className={labelClass()}>
            <span>المصدر</span>
            <select className={inputClass()} value={sourceFilter} onChange={event => setSourceFilter(event.target.value as TransferSource | "all")}>
              <option value="all">جميع المصادر</option>
              {SOURCES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className={labelClass()}>
            <span>الحساب / اسم الكشف</span>
            <select className={inputClass()} value={accountFilter} onChange={event => setAccountFilter(event.target.value)}>
              <option value="all">جميع الحسابات</option>
              {accountOptions.map(account => <option key={account} value={account}>{account}</option>)}
            </select>
          </label>
          <label className={labelClass()}>
            <span>الصنف</span>
            <select className={inputClass()} value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}>
              <option value="all">كل الأصناف</option>
              <option value="__uncategorized__">غير مصنف</option>
              {categories.map(category => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
          <label className={labelClass()}>
            <span>اتجاه الحركة</span>
            <select className={inputClass()} value={directionFilter} onChange={event => setDirectionFilter(event.target.value as TransferRecord["direction"] | "all")}>
              <option value="all">الوارد والصادر</option>
              <option value="incoming">الوارد فقط</option>
              <option value="outgoing">الصادر فقط</option>
            </select>
          </label>
          <label className={labelClass()}>
            <span>الشهر</span>
            <select className={inputClass()} value={monthFilter} onChange={event => setMonthFilter(event.target.value)}>
              <option value="all">جميع الأشهر</option>
              {monthOptions.map(month => <option key={month} value={month}>{formatMonthKey(month)}</option>)}
            </select>
          </label>
          <label className={labelClass()}>
            <span>ترتيب النتائج</span>
            <select className={inputClass()} value={sortOrder} onChange={event => setSortOrder(event.target.value as typeof sortOrder)}>
              <option value="date-asc">التاريخ: الأقدم أولاً</option>
              <option value="date-desc">التاريخ: الأحدث أولاً</option>
              <option value="amount-asc">المبلغ: الأقل أولاً</option>
              <option value="amount-desc">المبلغ: الأعلى أولاً</option>
            </select>
          </label>
          <label className={labelClass()}><span>من تاريخ</span><input className={inputClass()} type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></label>
          <label className={labelClass()}><span>إلى تاريخ</span><input className={inputClass()} type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} /></label>
          <label className={labelClass()}><span>المبلغ من</span><input className={inputClass()} inputMode="decimal" value={minimum} onChange={event => setMinimum(event.target.value)} placeholder="مثال: 700 أو 700 شيكل" /></label>
          <label className={labelClass()}><span>المبلغ إلى</span><input className={inputClass()} inputMode="decimal" value={maximum} onChange={event => setMaximum(event.target.value)} placeholder="مثال: 700 أو 700 شيكل" /></label>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex items-center gap-3">
            <button type="button" disabled={searching} onClick={applyFilters} className="rounded-lg bg-cyan-800 px-4 py-2 font-semibold text-white hover:bg-cyan-900 disabled:opacity-50"><Search className="ml-1 inline h-4 w-4" />بحث</button>
            <span>{searching ? "جارٍ البحث على دفعات..." : filtersDirty ? "عدّلت الفلاتر؛ اضغط بحث لتطبيقها." : `النتائج: ${filteredRecords.length.toLocaleString("ar")} حوالة`}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={searching || filtersDirty || !filteredRecords.length} onClick={exportFilteredRecords} className="inline-flex items-center gap-2 rounded-lg border border-emerald-700 px-3 py-2 font-semibold text-emerald-800 disabled:opacity-50"><FileSpreadsheet className="h-4 w-4" />تنزيل Excel</button>
            <button type="button" disabled={searching || filtersDirty || !filteredRecords.length} onClick={() => setPrintRows(filteredRecords)} className="inline-flex items-center gap-2 rounded-lg bg-cyan-800 px-3 py-2 font-semibold text-white disabled:opacity-50"><Printer className="h-4 w-4" />طباعة الكشف المفلتر ({filteredRecords.length.toLocaleString("ar")})</button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <button type="button" disabled={busy || visibleRecords.length === 0} onClick={() => togglePageSelection(!visibleRecords.every(record => selectedRecordIds.has(record.id)))} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50">
            {visibleRecords.length > 0 && visibleRecords.every(record => selectedRecordIds.has(record.id)) ? "إلغاء تحديد الصفحة" : "تحديد الصفحة الحالية"}
          </button>
          <button type="button" disabled={busy || filteredRecords.length === 0} onClick={selectFilteredExceptOther} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50">
            تحديد الكل ما عدا «صنف آخر»
          </button>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            تصنيف المحدد إلى
            <select className="rounded-lg border border-slate-300 bg-white px-3 py-2" value={bulkCategory} onChange={event => setBulkCategory(event.target.value)} disabled={busy}>
              {categories.map(category => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
          <button type="button" disabled={busy || selectedRecordIds.size === 0} onClick={() => void applyCategoryToSelected()} className="rounded-lg bg-cyan-800 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
            تطبيق على المحدد ({selectedRecordIds.size.toLocaleString("ar")})
          </button>
        </div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[760px] text-right text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-3"><input type="checkbox" aria-label="تحديد جميع حوالات الصفحة الحالية" checked={visibleRecords.length > 0 && visibleRecords.every(record => selectedRecordIds.has(record.id))} onChange={event => togglePageSelection(event.target.checked)} disabled={busy || visibleRecords.length === 0} /></th>
                <th className="px-3 py-3">التاريخ</th><th className="px-3 py-3">الحساب / الكشف</th><th className="px-3 py-3">الاسم</th>
                <th className="px-3 py-3">الرقم المرجعي</th><th className="px-3 py-3">الاتجاه</th><th className="px-3 py-3">المبلغ</th><th className="px-3 py-3">الصنف</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.map(record => <TransferTableRow key={record.id} record={record} categories={categories} disabled={busy} selected={selectedRecordIds.has(record.id)} onToggleSelected={() => toggleRecordSelection(record.id)} onOpenNote={() => openTransferNote(record)} onCategoryChange={category => void updateRecordCategory(record, category)} />)}
              {visibleRecords.length === 0 && <tr><td colSpan={8} className="px-4 py-12 text-center text-sm text-slate-500">لا توجد حوالات مطابقة للفلاتر المحددة.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3">
          <button type="button" disabled={page === 0} onClick={() => setPage(current => Math.max(0, current - 1))} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold disabled:opacity-40"><ChevronRight className="h-4 w-4" /> السابق</button>
          <span className="text-xs text-slate-500">صفحة {Math.min(page + 1, pageCount).toLocaleString("ar")} من {pageCount.toLocaleString("ar")}</span>
          <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(current => Math.min(pageCount - 1, current + 1))} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold disabled:opacity-40">التالي <ChevronLeft className="h-4 w-4" /></button>
        </div>
      </section>

      {data.imports.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-bold text-slate-900">سجل ملفات الاستيراد</h2>
          <div className="divide-y divide-slate-100">
            {data.imports.map(item => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0"><span className="font-semibold text-slate-800">{item.accountName ? `${item.accountName} - ${item.currency || "عملة غير محددة"}` : item.fileName}</span><span className="mr-2 text-slate-500">· {item.fileName} · {sourceLabel(item.source)}</span></div>
                <div className="flex items-center gap-3 text-slate-500">
                  <span>{new Date(item.importedAt).toLocaleString("ar")} · أضيفت {item.importedCount.toLocaleString("ar")} · لم تُستورد {item.duplicateCount.toLocaleString("ar")}</span>
                  <button type="button" disabled={busy} onClick={() => void deleteImport(item)} title="حذف الملف والحوالات المرتبطة به" className="rounded-lg p-2 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {noteRecord && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setNoteRecord(null) }}>
        <form role="dialog" aria-modal="true" aria-labelledby="transfer-note-title" onSubmit={event => void saveTransferNote(event)} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="transfer-note-title" className="text-lg font-bold text-slate-900">ملاحظة الحوالة</h2>
              <p className="mt-1 text-xs text-slate-500">{noteRecord.date} · {noteRecord.name || "حوالة بدون اسم"} · {formatAmount(noteRecord.amount)} {noteRecord.currency}</p>
            </div>
            <button type="button" onClick={() => setNoteRecord(null)} aria-label="إغلاق" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
          </div>
          <label className={labelClass()}><span>الاسم / عنوان الملاحظة</span><input className={inputClass()} value={noteName} onChange={event => setNoteName(event.target.value)} required /></label>
          <label className={labelClass()}><span>تاريخ الملاحظة</span><input className={inputClass()} type="date" value={noteDate} onChange={event => setNoteDate(event.target.value)} required /></label>
          <label className={labelClass()}><span>نص الملاحظة</span><textarea className={`${inputClass()} min-h-32`} value={noteText} onChange={event => setNoteText(event.target.value)} required /></label>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setNoteRecord(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">إلغاء</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-cyan-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">حفظ الملاحظة</button>
          </div>
        </form>
      </div>}
      {printRows && <section className="transfer-print-report hidden bg-white p-4 text-black" dir="rtl">
        <div className="report-print-logo"><img src={TASWIYAH_LOGO_PATH} alt="شعار تسوية هب" /></div>
        <header className="mb-4 text-center">
          <h1 className="text-lg font-bold">كشف الحوالات المفلتر</h1>
          <p className="mt-1 text-xs">{printRows.length.toLocaleString("ar")} حوالة · تاريخ الطباعة {new Date().toLocaleDateString("ar")}</p>
        </header>
        <div className="mb-3 grid grid-cols-2 gap-2 text-xs">
          <p>إجمالي الوارد: {formatCurrencyTotals(sumCurrencies(printRows, "incoming"))}</p>
          <p>إجمالي الصادر: {formatCurrencyTotals(sumCurrencies(printRows, "outgoing"))}</p>
        </div>
        <table className="w-full border-collapse text-right text-xs">
          <thead><tr>{["التاريخ", "الحساب / الكشف", "الاسم", "الرقم المرجعي", "الاتجاه", "المبلغ"].map(label => <th key={label} className="border border-slate-500 bg-white px-2 py-1.5">{label}</th>)}</tr></thead>
          <tbody>{printRows.map(record => <tr key={record.id}>
            <td className="border border-slate-400 px-2 py-1.5">{record.date}</td>
            <td className="border border-slate-400 px-2 py-1.5">{transferAccountLabel(record)}</td>
            <td className="border border-slate-400 px-2 py-1.5">{record.name || "—"}</td>
            <td className="border border-slate-400 px-2 py-1.5">{record.reference || "—"}</td>
            <td className="border border-slate-400 px-2 py-1.5">{record.direction === "incoming" ? "وارد" : "صادر"}</td>
            <td className="border border-slate-400 px-2 py-1.5">{formatAmount(record.amount)} {record.currency}</td>
          </tr>)}</tbody>
        </table>
      </section>}
    </div>
  )
}

function TransferTableRow({
  record,
  categories,
  disabled,
  selected,
  onToggleSelected,
  onOpenNote,
  onCategoryChange,
}: {
  record: TransferRecord
  categories: string[]
  disabled: boolean
  selected: boolean
  onToggleSelected: () => void
  onOpenNote: () => void
  onCategoryChange: (category: string) => void
}) {
  const incoming = record.direction === "incoming"
  return (
    <tr className="cursor-pointer border-t border-slate-100 align-top hover:bg-slate-50" onClick={onOpenNote} onKeyDown={event => {
      if ((event.key === "Enter" || event.key === " ") && event.target === event.currentTarget) {
        event.preventDefault()
        onOpenNote()
      }
    }} tabIndex={0} title="اضغط لفتح ملاحظة الحوالة">
      <td className="px-3 py-3" onClick={event => event.stopPropagation()}>
        <input type="checkbox" aria-label={`تحديد حوالة ${record.name || record.date}`} checked={selected} onChange={onToggleSelected} disabled={disabled} />
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-700">{record.date}</td>
      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">{transferAccountLabel(record)}</td>
      <td className="max-w-48 px-3 py-3 font-medium text-slate-900">
        <span className="inline-flex items-center gap-1">{record.name || "—"}{record.noteText && <MessageSquare className="h-3.5 w-3.5 text-cyan-700" aria-label="توجد ملاحظة" />}</span>
      </td>
      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate-700">{record.reference || "—"}</td>
      <td className={`whitespace-nowrap px-3 py-3 text-xs font-semibold ${incoming ? "text-emerald-700" : "text-rose-700"}`}>{incoming ? "وارد" : "صادر"}</td>
      <td className={`whitespace-nowrap px-3 py-3 font-semibold ${incoming ? "text-emerald-800" : "text-rose-800"}`}>{formatAmount(record.amount)} {record.currency}</td>
      <td className="min-w-48 px-3 py-2" onClick={event => event.stopPropagation()}>
        <select aria-label={`تصنيف حركة ${record.name || record.date}`} disabled={disabled} value={record.category ?? ""} onChange={event => onCategoryChange(event.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs outline-none focus:border-cyan-600 disabled:opacity-50">
          <option value="">غير مصنف</option>
          {categories.map(category => <option key={category} value={category}>{category}</option>)}
        </select>
      </td>
    </tr>
  )
}
