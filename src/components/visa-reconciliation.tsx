"use client"

import { useEffect, useMemo, useState, type ChangeEvent, type Dispatch, type SetStateAction, type ReactNode } from "react"
import * as XLSX from "xlsx"
import { ArrowRight, CreditCard, Download, FileSpreadsheet, Link2, Search, Trash2, Upload } from "lucide-react"
import { centralStorageEnabled, centralStorageGet, centralStorageSet } from "../lib/central-storage"

type VisaInvoice = { id: string; number: string; date: string; customer: string; card: string; amount: number; note: string }
type SonySale = { id: string; date: string; customer: string; card: string; amount: number; authorization: string; bankReference?: string }
type Authorization = { id: string; date: string; authorization: string; card: string; amount: number; bankReference: string; source: "bank" | "merchant_commission"; sourceLabel: string }
type VisaLink = { id: string; invoiceId: string; invoiceIds?: string[]; sonyId: string; authorizationId?: string; createdAt: string; confirmedDate?: string }
type VisaLinkGroup = { links: VisaLink[]; invoiceIds: string[] }
type PendingVisaMatch = { id: string; invoiceId: string; sonyId: string; authorizationId: string; createdAt: string }
type VisaData = { invoices: VisaInvoice[]; sony: SonySale[]; authorizations: Authorization[]; links: VisaLink[]; pendingMatches: PendingVisaMatch[] }
type AmountSort = "none" | "asc" | "desc"
type InvoiceStatusFilter = "all" | "confirmed" | "partial" | "pending"
type MatchFilters = { search: string; dateFrom: string; dateTo: string; minAmount: string; maxAmount: string }
const PENDING_MERCHANT_AUTHORIZATIONS_KEY = "visa_reconciliation_pending_merchant_authorizations"

const EMPTY_DATA: VisaData = { invoices: [], sony: [], authorizations: [], links: [], pendingMatches: [] }
const INPUT_CLASS = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100"

function linkedInvoiceIds(link: VisaLink) {
  return link.invoiceIds?.length ? link.invoiceIds : [link.invoiceId]
}

function linkContainsInvoice(link: VisaLink, invoiceId: string) {
  return linkedInvoiceIds(link).includes(invoiceId)
}

function groupVisaLinks(links: VisaLink[]): VisaLinkGroup[] {
  const remaining = new Set(links)
  const groups: VisaLinkGroup[] = []
  while (remaining.size) {
    const first = remaining.values().next().value
    if (!first) break
    remaining.delete(first)
    const groupLinks = [first]
    const invoiceIds = new Set(linkedInvoiceIds(first))
    const sonyIds = new Set([first.sonyId])
    const authorizationIds = new Set(first.authorizationId ? [first.authorizationId] : [])
    let foundRelatedLink = true
    while (foundRelatedLink) {
      foundRelatedLink = false
      for (const link of remaining) {
        const related = linkedInvoiceIds(link).some(id => invoiceIds.has(id))
          || sonyIds.has(link.sonyId)
          || (!!link.authorizationId && authorizationIds.has(link.authorizationId))
        if (!related) continue
        remaining.delete(link)
        groupLinks.push(link)
        linkedInvoiceIds(link).forEach(id => invoiceIds.add(id))
        sonyIds.add(link.sonyId)
        if (link.authorizationId) authorizationIds.add(link.authorizationId)
        foundRelatedLink = true
      }
    }
    groups.push({ links: groupLinks, invoiceIds: Array.from(invoiceIds) })
  }
  return groups
}

function createId() {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function localDateValue() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function formatAmount(value: number) {
  return new Intl.NumberFormat("ar-PS", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function roundAmount(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function normalizeCard(value: unknown) {
  return String(value ?? "")
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/\D/g, "")
}

function normalizeAuthorization(value: unknown) {
  return String(value ?? "")
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .toLocaleUpperCase("en-US")
    .replace(/[^\p{L}\p{N}]/gu, "")
}

function extractAuthorizationCode(...values: unknown[]) {
  const cleanedValues = values.map(value =>
    String(value ?? "")
      .replace(/مشتريات\s*\/?\s*عمولة\s*تجار/gi, " ")
      .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
      .trim(),
  )
  const threePartCode = /(?:^|\/)\s*([\p{L}\p{N}-]+)\s*\/\s*([\p{L}\p{N}-]+)\s*\/\s*([\p{L}\p{N}-]+)(?:\/|$)/u
  for (const value of cleanedValues) {
    const match = value.match(threePartCode)
    if (match) return normalizeAuthorization(match[2])
  }
  const slashDelimitedCode = /(?:^|\/)\s*([\p{L}\p{N}-]{4,})\s*\//u
  for (const value of cleanedValues) {
    const match = value.match(slashDelimitedCode)
    if (match) return normalizeAuthorization(match[1])
  }
  for (const value of cleanedValues) {
    const match = value.match(/\b(?:BPT|B[PT])[\w-]*\d+\b/i)
    if (match) return normalizeAuthorization(match[0])
  }
  return normalizeAuthorization(cleanedValues.find(value => normalizeAuthorization(value)) ?? "")
}

function toAmount(value: unknown) {
  if (typeof value === "number") return value
  const parsed = Number(String(value ?? "").replace(/,/g, "").replace(/[^\d.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : 0
}

function normalizeSearchText(value: unknown) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .toLocaleLowerCase("ar")
    .trim()
}

function amountSearchValues(amount: number | undefined) {
  return amount === undefined ? [] : [amount, amount.toFixed(2), formatAmount(amount)]
}

function matchesMatchFilters(filters: MatchFilters, values: unknown[], amounts: number[], dates: string[]) {
  const query = normalizeSearchText(filters.search)
  if (query && !values.some(value => normalizeSearchText(value).includes(query))) return false
  if (filters.minAmount !== "" || filters.maxAmount !== "") {
    const min = filters.minAmount === "" ? Number.NEGATIVE_INFINITY : toAmount(filters.minAmount)
    const max = filters.maxAmount === "" ? Number.POSITIVE_INFINITY : toAmount(filters.maxAmount)
    if (!amounts.some(amount => amount >= min && amount <= max)) return false
  }
  if (filters.dateFrom || filters.dateTo) {
    if (!dates.some(date => !!date && (!filters.dateFrom || date >= filters.dateFrom) && (!filters.dateTo || date <= filters.dateTo))) return false
  }
  return true
}

function normalizedHeader(value: unknown) {
  return String(value ?? "").toLocaleLowerCase("ar")
    .replace(/[_\-]+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function findHeader(headers: string[], patterns: RegExp[]) {
  return headers.find(header => patterns.some(pattern => pattern.test(normalizedHeader(header))))
}

function excelDate(value: unknown): string {
  if (value instanceof Date) {
    const year = value.getFullYear()
    const month = String(value.getMonth() + 1).padStart(2, "0")
    const day = String(value.getDate()).padStart(2, "0")
    return `${year}-${month}-${day}`
  }
  if (typeof value === "number") {
    const date = XLSX.SSF.parse_date_code(value)
    if (date) return `${date.y}-${String(date.m).padStart(2, "0")}-${String(date.d).padStart(2, "0")}`
  }
  const text = String(value ?? "").trim()
  const isoDateTime = text.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:\s+\d{1,2}:\d{2}(?:\s*[AP]M)?)?/i)
  if (isoDateTime) {
    const [, year, month, day] = isoDateTime
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
  }
  const parts = text.match(/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})/)
  if (!parts) return ""
  const [, first, second, third] = parts
  if (first.length === 4) return `${first}-${second.padStart(2, "0")}-${third.padStart(2, "0")}`
  return `${third}-${second.padStart(2, "0")}-${first.padStart(2, "0")}`
}

async function readWorkbook(file: File) {
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: "array", cellDates: true })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" })
}

async function readWorkbookMatrix(file: File) {
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: "array", cellDates: true })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, { defval: "", header: 1 })
}

export function VisaReconciliation({ username, onBack }: { username: string; onBack: () => void }) {
  const storageKey = `visa_reconciliation:${username.normalize("NFKC").trim().toLocaleLowerCase("en-US")}`
  const [data, setData] = useState<VisaData>(EMPTY_DATA)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<"invoices" | "sony" | "authorizations" | "matched" | "pending" | "confirmed" | "totals">("invoices")
  const [invoiceDateFrom, setInvoiceDateFrom] = useState("")
  const [invoiceDateTo, setInvoiceDateTo] = useState("")
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<InvoiceStatusFilter>("all")
  const [confirmedDateFrom, setConfirmedDateFrom] = useState("")
  const [confirmedDateTo, setConfirmedDateTo] = useState("")
  const [pendingSearch, setPendingSearch] = useState("")
  const [pendingDateFrom, setPendingDateFrom] = useState("")
  const [pendingDateTo, setPendingDateTo] = useState("")
  const [pendingMinAmount, setPendingMinAmount] = useState("")
  const [pendingMaxAmount, setPendingMaxAmount] = useState("")
  const [confirmedSearch, setConfirmedSearch] = useState("")
  const [confirmedFilterDateFrom, setConfirmedFilterDateFrom] = useState("")
  const [confirmedFilterDateTo, setConfirmedFilterDateTo] = useState("")
  const [confirmedMinAmount, setConfirmedMinAmount] = useState("")
  const [confirmedMaxAmount, setConfirmedMaxAmount] = useState("")
  const [search, setSearch] = useState("")
  const [invoiceDraft, setInvoiceDraft] = useState({ number: "", date: localDateValue(), customer: "", card: "", amount: "", note: "" })
  const [sonyDraft, setSonyDraft] = useState({ date: localDateValue(), customer: "", card: "", amount: "", authorization: "" })
  const [authorizationDraft, setAuthorizationDraft] = useState({ date: localDateValue(), authorization: "", card: "", amount: "", bankReference: "" })
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<Set<string>>(new Set())
  const [selectedDeleteInvoiceIds, setSelectedDeleteInvoiceIds] = useState<Set<string>>(new Set())
  const [selectedSonyIds, setSelectedSonyIds] = useState<Set<string>>(new Set())
  const [selectedAuthorizationIds, setSelectedAuthorizationIds] = useState<Set<string>>(new Set())
  const [selectedLinkForAuthorizationId, setSelectedLinkForAuthorizationId] = useState("")
  const [selectedPendingMatchId, setSelectedPendingMatchId] = useState("")
  const [autoMatchNotice, setAutoMatchNotice] = useState("")
  const [matchInvoiceSearch, setMatchInvoiceSearch] = useState("")
  const [matchInvoiceMin, setMatchInvoiceMin] = useState("")
  const [matchInvoiceMax, setMatchInvoiceMax] = useState("")
  const [matchInvoiceSort, setMatchInvoiceSort] = useState<AmountSort>("none")
  const [matchSonySearch, setMatchSonySearch] = useState("")
  const [matchSonyMin, setMatchSonyMin] = useState("")
  const [matchSonyMax, setMatchSonyMax] = useState("")
  const [matchSonySort, setMatchSonySort] = useState<AmountSort>("none")
  const [matchAuthorizationSearch, setMatchAuthorizationSearch] = useState("")
  const [matchAuthorizationMin, setMatchAuthorizationMin] = useState("")
  const [matchAuthorizationMax, setMatchAuthorizationMax] = useState("")
  const [matchAuthorizationSort, setMatchAuthorizationSort] = useState<AmountSort>("none")
  const [pendingMerchantAuthorizations, setPendingMerchantAuthorizations] = useState<Authorization[]>([])
  const [sonySearch, setSonySearch] = useState("")
  const [sonyMinAmount, setSonyMinAmount] = useState("")
  const [sonyMaxAmount, setSonyMaxAmount] = useState("")
  const [sonySort, setSonySort] = useState<AmountSort>("none")
  const [authorizationSearch, setAuthorizationSearch] = useState("")
  const [authorizationMinAmount, setAuthorizationMinAmount] = useState("")
  const [authorizationMaxAmount, setAuthorizationMaxAmount] = useState("")
  const [authorizationSort, setAuthorizationSort] = useState<AmountSort>("none")
  const [importChoiceOpen, setImportChoiceOpen] = useState(false)
  const [pendingImportedInvoices, setPendingImportedInvoices] = useState<VisaInvoice[]>([])
  const [duplicateGroups, setDuplicateGroups] = useState<VisaInvoice[][]>([])
  const [duplicateDecisionsOpen, setDuplicateDecisionsOpen] = useState(false)
  const [keptDuplicateIds, setKeptDuplicateIds] = useState<Set<string>>(new Set())
  const [invoiceDetails, setInvoiceDetails] = useState<VisaInvoice | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    void (async () => {
      try {
        const stored = centralStorageEnabled
          ? await centralStorageGet<VisaData>(storageKey)
          : JSON.parse(localStorage.getItem(storageKey) || "null")
        if (active) setData(stored
          ? { ...EMPTY_DATA, ...stored, pendingMatches: Array.isArray(stored.pendingMatches) ? stored.pendingMatches : [] }
          : EMPTY_DATA)
      } catch (error) {
        console.error("تعذر تحميل مطابقة الفيزا:", error)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => { active = false }
  }, [storageKey])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const queued = centralStorageEnabled
          ? await centralStorageGet<Authorization[]>(PENDING_MERCHANT_AUTHORIZATIONS_KEY)
          : JSON.parse(localStorage.getItem(PENDING_MERCHANT_AUTHORIZATIONS_KEY) || "[]") as Authorization[]
        if (active) setPendingMerchantAuthorizations(Array.isArray(queued) ? queued : [])
      } catch (error) {
        console.error("تعذر تحميل حركات عمولة التجار المرسلة للاستقبال:", error)
      }
    })()
    return () => { active = false }
  }, [])

  useEffect(() => {
    const invoiceIds = new Set(data.invoices.map(invoice => invoice.id))
    setSelectedDeleteInvoiceIds(current => {
      const next = new Set(Array.from(current).filter(id => invoiceIds.has(id)))
      return next.size === current.size ? current : next
    })
  }, [data.invoices])

  const save = async (next: VisaData) => {
    setData(next)
    if (centralStorageEnabled) await centralStorageSet(storageKey, next)
    else localStorage.setItem(storageKey, JSON.stringify(next))
  }

  const savePendingMerchantAuthorizations = async (next: Authorization[]) => {
    setPendingMerchantAuthorizations(next)
    if (centralStorageEnabled) await centralStorageSet(PENDING_MERCHANT_AUTHORIZATIONS_KEY, next)
    else localStorage.setItem(PENDING_MERCHANT_AUTHORIZATIONS_KEY, JSON.stringify(next))
  }

  const receivePendingMerchantAuthorization = async (authorization: Authorization) => {
    const duplicate = data.authorizations.some(row =>
      row.bankReference === authorization.bankReference
      && row.date === authorization.date
      && row.amount === authorization.amount
    )
    if (!duplicate) await save({ ...data, authorizations: [authorization, ...data.authorizations] })
    await savePendingMerchantAuthorizations(pendingMerchantAuthorizations.filter(row => row.id !== authorization.id))
  }

  const rejectPendingMerchantAuthorization = async (authorizationId: string) => {
    await savePendingMerchantAuthorizations(pendingMerchantAuthorizations.filter(row => row.id !== authorizationId))
  }

  const sonyById = useMemo(() => new Map(data.sony.map(row => [row.id, row])), [data.sony])
  const authorizationById = useMemo(() => new Map(data.authorizations.map(row => [row.id, row])), [data.authorizations])
  const invoiceById = useMemo(() => new Map(data.invoices.map(row => [row.id, row])), [data.invoices])
  const linkGroups = useMemo(() => groupVisaLinks(data.links), [data.links])
  const visibleSonyRows = useMemo(() => {
    const query = sonySearch.trim().toLocaleLowerCase("ar")
    return data.sony.filter(row =>
      (!query || `${row.customer} ${row.card} ${row.authorization} ${row.date} ${row.bankReference ?? ""}`.toLocaleLowerCase("ar").includes(query))
      && (sonyMinAmount === "" || row.amount >= toAmount(sonyMinAmount))
      && (sonyMaxAmount === "" || row.amount <= toAmount(sonyMaxAmount))
    ).sort((a, b) => sonySort === "asc" ? a.amount - b.amount : sonySort === "desc" ? b.amount - a.amount : 0)
  }, [data.sony, sonySearch, sonyMinAmount, sonyMaxAmount, sonySort])
  const visibleAuthorizationRows = useMemo(() => {
    const query = authorizationSearch.trim().toLocaleLowerCase("ar")
    return data.authorizations.filter(row =>
      (!query || `${row.authorization} ${row.card} ${row.date} ${row.bankReference} ${row.sourceLabel}`.toLocaleLowerCase("ar").includes(query))
      && (authorizationMinAmount === "" || row.amount >= toAmount(authorizationMinAmount))
      && (authorizationMaxAmount === "" || row.amount <= toAmount(authorizationMaxAmount))
    ).sort((a, b) => authorizationSort === "asc" ? a.amount - b.amount : authorizationSort === "desc" ? b.amount - a.amount : 0)
  }, [data.authorizations, authorizationSearch, authorizationMinAmount, authorizationMaxAmount, authorizationSort])
  const visibleMatchInvoices = useMemo(() => data.invoices.filter(row =>
    (!matchInvoiceSearch.trim() || `${row.number} ${row.customer} ${row.card}`.toLocaleLowerCase("ar").includes(matchInvoiceSearch.trim().toLocaleLowerCase("ar")))
    && (matchInvoiceMin === "" || row.amount >= toAmount(matchInvoiceMin))
    && (matchInvoiceMax === "" || row.amount <= toAmount(matchInvoiceMax))
  ).sort((a, b) => matchInvoiceSort === "asc" ? a.amount - b.amount : matchInvoiceSort === "desc" ? b.amount - a.amount : 0),
  [data.invoices, matchInvoiceSearch, matchInvoiceMin, matchInvoiceMax, matchInvoiceSort])
  const visibleMatchSony = useMemo(() => data.sony.filter(row =>
    (!matchSonySearch.trim() || `${row.customer} ${row.card} ${row.authorization} ${row.date} ${row.bankReference ?? ""}`.toLocaleLowerCase("ar").includes(matchSonySearch.trim().toLocaleLowerCase("ar")))
    && (matchSonyMin === "" || row.amount >= toAmount(matchSonyMin))
    && (matchSonyMax === "" || row.amount <= toAmount(matchSonyMax))
  ).sort((a, b) => matchSonySort === "asc" ? a.amount - b.amount : matchSonySort === "desc" ? b.amount - a.amount : 0),
  [data.sony, matchSonySearch, matchSonyMin, matchSonyMax, matchSonySort])
  const visibleMatchAuthorizations = useMemo(() => data.authorizations.filter(row =>
    (!matchAuthorizationSearch.trim() || `${row.authorization} ${row.card} ${row.date} ${row.bankReference} ${row.sourceLabel}`.toLocaleLowerCase("ar").includes(matchAuthorizationSearch.trim().toLocaleLowerCase("ar")))
    && (matchAuthorizationMin === "" || row.amount >= toAmount(matchAuthorizationMin))
    && (matchAuthorizationMax === "" || row.amount <= toAmount(matchAuthorizationMax))
  ).sort((a, b) => matchAuthorizationSort === "asc" ? a.amount - b.amount : matchAuthorizationSort === "desc" ? b.amount - a.amount : 0),
  [data.authorizations, matchAuthorizationSearch, matchAuthorizationMin, matchAuthorizationMax, matchAuthorizationSort])
  const selectableMatchInvoices = useMemo(() => visibleMatchInvoices.filter(invoice =>
    !data.links.some(link => linkContainsInvoice(link, invoice.id))
    && !data.pendingMatches.some(match => match.invoiceId === invoice.id && match.id !== selectedPendingMatchId)
  ), [visibleMatchInvoices, data.links, data.pendingMatches, selectedPendingMatchId])
  const selectableMatchSony = useMemo(() => visibleMatchSony.filter(row =>
    !data.links.some(link => link.sonyId === row.id)
    && !data.pendingMatches.some(match => match.sonyId === row.id && match.id !== selectedPendingMatchId)
  ), [visibleMatchSony, data.links, data.pendingMatches, selectedPendingMatchId])
  const selectableMatchAuthorizations = useMemo(() => visibleMatchAuthorizations.filter(row =>
    !data.links.some(link => link.authorizationId === row.id)
    && !data.pendingMatches.some(match => match.authorizationId === row.id && match.id !== selectedPendingMatchId)
  ), [visibleMatchAuthorizations, data.links, data.pendingMatches, selectedPendingMatchId])

  const invoiceStatus = (invoice: VisaInvoice) => {
    const group = linkGroups.find(row => row.invoiceIds.includes(invoice.id))
    if (!group) return "pending"
    const complete = group.links.length > 0 && group.links.every(link => {
      const allInvoicesExist = linkedInvoiceIds(link).every(id => data.invoices.some(row => row.id === id))
      return allInvoicesExist
        && sonyById.has(link.sonyId)
        && !!link.authorizationId
        && authorizationById.has(link.authorizationId)
    })
    return complete ? "confirmed" : "partial"
  }

  const invoiceConfirmedDate = (invoice: VisaInvoice) => {
    const links = data.links.filter(link => linkContainsInvoice(link, invoice.id) && link.confirmedDate)
    if (!links.length) return ""
    return links.map(link => link.confirmedDate!).sort().at(-1) ?? ""
  }

  const confirmedInvoiceIds = new Set(data.invoices.filter(invoice => invoiceStatus(invoice) === "confirmed").map(invoice => invoice.id))
  const confirmedLinks = data.links.filter(link => linkedInvoiceIds(link).every(id => confirmedInvoiceIds.has(id)))
  const incompleteLinks = data.links.filter(link => !linkedInvoiceIds(link).every(id => confirmedInvoiceIds.has(id)))
  const pendingFilters: MatchFilters = {
    search: pendingSearch,
    dateFrom: pendingDateFrom,
    dateTo: pendingDateTo,
    minAmount: pendingMinAmount,
    maxAmount: pendingMaxAmount,
  }
  const confirmedFilters: MatchFilters = {
    search: confirmedSearch,
    dateFrom: confirmedFilterDateFrom,
    dateTo: confirmedFilterDateTo,
    minAmount: confirmedMinAmount,
    maxAmount: confirmedMaxAmount,
  }
  const pendingFiltersInvalid = (pendingDateFrom && pendingDateTo && pendingDateFrom > pendingDateTo)
    || (pendingMinAmount !== "" && pendingMaxAmount !== "" && toAmount(pendingMinAmount) > toAmount(pendingMaxAmount))
  const confirmedFiltersInvalid = (confirmedFilterDateFrom && confirmedFilterDateTo && confirmedFilterDateFrom > confirmedFilterDateTo)
    || (confirmedMinAmount !== "" && confirmedMaxAmount !== "" && toAmount(confirmedMinAmount) > toAmount(confirmedMaxAmount))
  const visiblePendingMatches = pendingFiltersInvalid ? [] : data.pendingMatches.filter(match => {
    const invoice = invoiceById.get(match.invoiceId)
    const sony = sonyById.get(match.sonyId)
    const authorization = authorizationById.get(match.authorizationId)
    return matchesMatchFilters(
      pendingFilters,
      [
        invoice?.customer, invoice?.number, invoice?.card, invoice?.date, ...amountSearchValues(invoice?.amount),
        sony?.customer, sony?.card, sony?.authorization, normalizeAuthorization(sony?.authorization), sony?.date, ...amountSearchValues(sony?.amount),
        authorization?.authorization, normalizeAuthorization(authorization?.authorization), authorization?.card, authorization?.date, ...amountSearchValues(authorization?.amount),
      ],
      [invoice?.amount, sony?.amount, authorization?.amount].filter((amount): amount is number => amount !== undefined),
      [invoice?.date ?? "", sony?.date ?? "", authorization?.date ?? ""],
    )
  })
  const visibleConfirmedLinks = confirmedFiltersInvalid ? [] : confirmedLinks.filter(link => {
    const invoices = linkedInvoiceIds(link).map(id => invoiceById.get(id)).filter((invoice): invoice is VisaInvoice => !!invoice)
    const sony = sonyById.get(link.sonyId)
    const authorization = link.authorizationId ? authorizationById.get(link.authorizationId) : undefined
    const invoiceTotal = roundAmount(invoices.reduce((sum, invoice) => sum + invoice.amount, 0))
    return matchesMatchFilters(
      confirmedFilters,
      [
        ...invoices.flatMap(invoice => [invoice.customer, invoice.number, invoice.card, invoice.date, ...amountSearchValues(invoice.amount)]),
        sony?.customer, sony?.card, sony?.authorization, normalizeAuthorization(sony?.authorization), sony?.date, ...amountSearchValues(sony?.amount),
        authorization?.authorization, normalizeAuthorization(authorization?.authorization), authorization?.card, authorization?.date, ...amountSearchValues(authorization?.amount), link.confirmedDate,
        ...amountSearchValues(invoiceTotal),
      ],
      [invoiceTotal, sony?.amount, authorization?.amount].filter((amount): amount is number => amount !== undefined),
      [...invoices.map(invoice => invoice.date), sony?.date ?? "", authorization?.date ?? "", link.confirmedDate ?? ""],
    )
  })

  const filteredInvoices = useMemo(() => data.invoices.filter(invoice => {
    if (invoiceDateFrom && invoice.date < invoiceDateFrom) return false
    if (invoiceDateTo && invoice.date > invoiceDateTo) return false
    if (invoiceStatusFilter !== "all" && invoiceStatus(invoice) !== invoiceStatusFilter) return false
    const query = search.trim().toLocaleLowerCase("ar")
    return !query || [invoice.number, invoice.customer, invoice.card].some(value => String(value).toLocaleLowerCase("ar").includes(query))
  }), [data.invoices, data.links, data.sony, data.authorizations, invoiceDateFrom, invoiceDateTo, invoiceStatusFilter, search])

  const totals = useMemo(() => {
    const invoiceRows = filteredInvoices
    const invoiceTotal = roundAmount(invoiceRows.reduce((sum, invoice) => sum + invoice.amount, 0))
    const confirmedRows = invoiceRows.filter(invoice => {
      if (invoiceStatus(invoice) !== "confirmed") return false
      const date = invoiceConfirmedDate(invoice)
      if (confirmedDateFrom && (!date || date < confirmedDateFrom)) return false
      if (confirmedDateTo && (!date || date > confirmedDateTo)) return false
      return true
    })
    const confirmedTotal = roundAmount(confirmedRows.reduce((sum, invoice) => sum + invoice.amount, 0))
    const confirmedByDate = new Map<string, { amount: number; count: number }>()
    for (const invoice of invoiceRows) {
      let remaining = invoice.amount
      const countedDates = new Set<string>()
      const invoiceLinks = data.links.filter(row => linkContainsInvoice(row, invoice.id))
      const datedAuthorizations = invoiceLinks
        .map(link => ({ link, authorization: link.authorizationId ? authorizationById.get(link.authorizationId) : undefined }))
        .filter((row): row is { link: VisaLink; authorization: Authorization } => !!row.authorization)
        .filter(row => {
          const date = row.authorization.date || "غير محدد"
          return (!confirmedDateFrom || date === "غير محدد" || date >= confirmedDateFrom)
            && (!confirmedDateTo || date === "غير محدد" || date <= confirmedDateTo)
        })
      for (let index = 0; index < datedAuthorizations.length; index += 1) {
        const { link, authorization } = datedAuthorizations[index]
        const date = authorization.date || "غير محدد"
        const isLastAuthorization = index === datedAuthorizations.length - 1
        const matchedAmount = roundAmount(Math.min(Math.max(0, remaining), isLastAuthorization ? remaining : authorization.amount))
        if (matchedAmount <= 0) continue
        remaining = roundAmount(Math.max(0, remaining - matchedAmount))
        const current = confirmedByDate.get(date) ?? { amount: 0, count: 0 }
        confirmedByDate.set(date, {
          amount: roundAmount(current.amount + matchedAmount),
          count: current.count + (countedDates.has(date) ? 0 : 1),
        })
        countedDates.add(date)
      }
    }
    const partialRows = invoiceRows.filter(invoice => invoiceStatus(invoice) === "partial")
    const partialTotal = roundAmount(partialRows.reduce((sum, invoice) => sum + invoice.amount, 0))
    const includedConfirmedInvoiceIds = new Set(confirmedRows.map(invoice => invoice.id))
    const differences = { sonyExcess: 0, sonyShort: 0, authorizationExcess: 0, authorizationShort: 0 }
    for (const group of linkGroups) {
      if (!group.invoiceIds.every(id => includedConfirmedInvoiceIds.has(id))) continue
      const groupInvoices = data.invoices.filter(invoice => group.invoiceIds.includes(invoice.id))
      const invoiceAmount = roundAmount(groupInvoices.reduce((sum, invoice) => sum + invoice.amount, 0))
      const sonyAmount = roundAmount(Array.from(new Set(group.links.map(link => link.sonyId)))
        .reduce((sum, sonyId) => sum + (sonyById.get(sonyId)?.amount ?? 0), 0))
      const authorizationAmount = roundAmount(Array.from(new Set(group.links.map(link => link.authorizationId).filter((id): id is string => !!id)))
        .reduce((sum, id) => sum + (authorizationById.get(id)?.amount ?? 0), 0))
      const sonyDifference = roundAmount(sonyAmount - invoiceAmount)
      const authorizationDifference = roundAmount(authorizationAmount - invoiceAmount)
      differences.sonyExcess = roundAmount(differences.sonyExcess + Math.max(0, sonyDifference))
      differences.sonyShort = roundAmount(differences.sonyShort + Math.max(0, -sonyDifference))
      differences.authorizationExcess = roundAmount(differences.authorizationExcess + Math.max(0, authorizationDifference))
      differences.authorizationShort = roundAmount(differences.authorizationShort + Math.max(0, -authorizationDifference))
    }
    return {
      invoiceRows: invoiceRows.length,
      invoiceTotal,
      confirmedRows: confirmedRows.length,
      confirmedTotal,
      partialRows: partialRows.length,
      partialTotal,
      differences,
      unconfirmedTotal: roundAmount(invoiceTotal - confirmedTotal),
      confirmedByDate: Array.from(confirmedByDate.entries())
        .map(([date, value]) => ({ date, ...value }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    }
  }, [filteredInvoices, data.links, data.invoices, sonyById, authorizationById, linkGroups, confirmedDateFrom, confirmedDateTo])

  const addInvoice = async () => {
    if (!invoiceDraft.number || !invoiceDraft.date || !invoiceDraft.amount) return
    const invoice: VisaInvoice = { id: createId(), number: invoiceDraft.number.trim(), date: invoiceDraft.date, customer: invoiceDraft.customer.trim(), card: normalizeCard(invoiceDraft.card), amount: roundAmount(toAmount(invoiceDraft.amount)), note: invoiceDraft.note.trim() }
    const matches = data.invoices.filter(existing =>
      existing.number.trim() === invoice.number
      && existing.customer.trim() === invoice.customer
      && existing.amount === invoice.amount
    )
    if (matches.length) {
      setPendingImportedInvoices([invoice])
      setDuplicateGroups([[...matches, invoice]])
      setKeptDuplicateIds(new Set([...matches.map(row => row.id), invoice.id]))
      setDuplicateDecisionsOpen(true)
      setInvoiceDraft({ number: "", date: localDateValue(), customer: "", card: "", amount: "", note: "" })
      return
    }
    await save({ ...data, invoices: [invoice, ...data.invoices] })
    setInvoiceDraft({ number: "", date: localDateValue(), customer: "", card: "", amount: "", note: "" })
  }

  const importInvoices = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const rows = await readWorkbookMatrix(file)
    if (!rows.length) return

    const findColumn = (patterns: RegExp[]) => {
      for (const row of rows) {
        for (let column = 0; column < row.length; column += 1) {
          const header = normalizedHeader(row[column])
          if (patterns.some(pattern => pattern.test(header))) return column
        }
      }
      return -1
    }
    const entryColumn = findColumn([/^رقم\s*القيد$/, /رقم\s*القيد/, /entry/i])
    const dateColumn = findColumn([/^التاريخ$/, /التاريخ/, /date/i])
    const debitColumn = findColumn([/^المدين$/, /مدين/, /debit/i])
    const statementColumn = findColumn([/^البيان$/, /البيان/, /بيان\s*القيد/, /description/i])
    const invoiceColumn = findColumn([/^بيان\s*القيد$/, /بيان\s*القيد/, /invoice/i])

    let carriedDate = ""
    let carriedEntryNumber = ""
    const imported: VisaInvoice[] = []
    for (const row of rows) {
      const rowValues = row.map(value => String(value ?? "").trim())
      const rowText = rowValues.join(" ")

      const explicitDate = excelDate(dateColumn >= 0 ? row[dateColumn] : rowValues.map(value => excelDate(value)).find(value => value))
      if (explicitDate) carriedDate = explicitDate

      const pageDateMatch = rowText.match(/(?:في|date)[:\s]*([0-9]{1,4}[./-][0-9]{1,2}[./-][0-9]{1,4})/i)
      if (pageDateMatch) {
        const pageDate = excelDate(pageDateMatch[1])
        if (pageDate) carriedDate = pageDate
      }

      if (/المجموع|الرصيد\s*$|نسخة\s*مرخصة|طبعه|رصيد\s*الصفحه|حركات\s*الحساب|رقم\s*الصفحة/.test(rowText)) continue

      const invoiceText = (invoiceColumn >= 0 ? String(row[invoiceColumn] ?? "").trim() : "")
        || rowValues.find(value => /فاتورة\s*بيع/i.test(value))
        || ""
      if (!invoiceText) continue
      const invoiceMatch = invoiceText.match(/فاتورة\s*بيع\s*([^/\s]+)/i)
      if (!invoiceMatch) continue

      const entryValue = String(entryColumn >= 0 ? row[entryColumn] ?? "" : "").trim()
      if (/^\d+$/.test(entryValue)) carriedEntryNumber = entryValue

      const debitValue = debitColumn >= 0 ? row[debitColumn] : ""
      const amount = roundAmount(toAmount(debitValue))
      if (amount <= 0) continue
      if (!/^[0-9]+(?:[.,][0-9]+)?$/.test(String(debitValue).replace(/,/g, "").trim())) continue

      const statementText = (statementColumn >= 0 ? String(row[statementColumn] ?? "").trim() : "")
        || rowValues.find(value => /بطاقة\s*ائتمان/i.test(value))
        || ""
      const cardMatch = statementText.match(/([0-9]{4})(?:\s*)$/)
      const card = normalizeCard(cardMatch?.[1] ?? "")
      const customer = statementText
        .replace(/^بطاقة\s*ائتمان\s*[/:-]?\s*/i, "")
        .replace(/(?:[/:-]\s*)?[0-9]{4}\s*$/, "")
        .replace(/^\s*[/-]+\s*/, "")
        .trim()
        || invoiceText.replace(/فاتورة\s*بيع\s*[^\s/]+[/-]?\s*/i, "").trim()
      const number = String(invoiceMatch[1] ?? "").replace(/\D/g, "")
        || invoiceMatch[1].replace(/[^\p{L}\p{N}]/gu, "")

      if (!number || !carriedDate) continue
      if (!imported.some(item => item.number === number && item.date === carriedDate && item.card === card && item.amount === amount)) {
        imported.push({
          id: createId(),
          number,
          date: carriedDate,
          customer,
          card,
          amount,
          note: carriedEntryNumber ? `استيراد من دفتر الأستاذ - رقم القيد ${carriedEntryNumber}` : "استيراد من دفتر الأستاذ",
        })
      }
    }

    if (!imported.length) {
      event.target.value = ""
      return
    }
    const duplicateKey = (invoice: VisaInvoice) =>
      `${invoice.number.trim()}|${invoice.customer.trim()}|${roundAmount(invoice.amount).toFixed(2)}`
    const groupedImported = new Map<string, VisaInvoice[]>()
    for (const invoice of imported) {
      const key = duplicateKey(invoice)
      groupedImported.set(key, [...(groupedImported.get(key) ?? []), invoice])
    }
    const exactNewInvoices = Array.from(groupedImported.values()).flatMap(group => group)
    setPendingImportedInvoices(exactNewInvoices)
    setDuplicateGroups([])
    setImportChoiceOpen(true)
    event.target.value = ""
  }

  const duplicateKey = (invoice: VisaInvoice) =>
    `${invoice.number.trim()}|${invoice.customer.trim()}|${roundAmount(invoice.amount).toFixed(2)}`

  const replaceImportedInvoices = async () => {
    await save({ ...data, invoices: pendingImportedInvoices, links: [], pendingMatches: [] })
    setImportChoiceOpen(false)
    setPendingImportedInvoices([])
  }

  const appendImportedInvoices = async () => {
    const duplicateKeyToCandidates = new Map<string, VisaInvoice[]>()

    for (const invoice of pendingImportedInvoices) {
      const key = duplicateKey(invoice)
      const existingMatches = data.invoices.filter(existing => duplicateKey(existing) === key)
      const importedMatches = pendingImportedInvoices.filter(imported => duplicateKey(imported) === key)
      if (existingMatches.length || importedMatches.length > 1) {
        const allCandidates = [...existingMatches, ...importedMatches]
        const uniqueCandidates = allCandidates.filter((candidate, index, list) =>
          list.findIndex(item => item.id === candidate.id) === index,
        )
        duplicateKeyToCandidates.set(key, uniqueCandidates)
      }
    }

    const groups = Array.from(duplicateKeyToCandidates.values())
    if (!groups.length) {
      const existingKeys = new Set(data.invoices.map(existing => duplicateKey(existing)))
      const uniqueImported = pendingImportedInvoices.filter(imported => !existingKeys.has(duplicateKey(imported)))
      await save({ ...data, invoices: [...uniqueImported, ...data.invoices] })
      setImportChoiceOpen(false)
      setPendingImportedInvoices([])
      return
    }

    const candidates = groups.flat()
    setDuplicateGroups(groups)
    setKeptDuplicateIds(new Set(candidates.map(candidate => candidate.id)))
    setImportChoiceOpen(false)
    setDuplicateDecisionsOpen(true)
  }

  const keepAllDuplicateCandidates = () => {
    const candidates = duplicateGroups.flat()
    setKeptDuplicateIds(new Set(candidates.map(candidate => candidate.id)))
  }

  const deleteAllDuplicateCandidates = () => {
    setKeptDuplicateIds(new Set())
  }

  const deleteInvoices = async (invoiceIds: Set<string>) => {
    if (!invoiceIds.size) return
    await save({
      ...data,
      invoices: data.invoices.filter(invoice => !invoiceIds.has(invoice.id)),
      links: data.links.filter(link => !linkedInvoiceIds(link).some(id => invoiceIds.has(id))),
      pendingMatches: data.pendingMatches.filter(match => !invoiceIds.has(match.invoiceId)),
    })
  }

  const deleteSelectedInvoices = async () => {
    const invoiceIds = new Set(data.invoices
      .filter(invoice => selectedDeleteInvoiceIds.has(invoice.id))
      .map(invoice => invoice.id))
    if (!invoiceIds.size) return
    if (!window.confirm(`هل تريد حذف الفواتير المحددة (${invoiceIds.size})؟ سيتم حذف روابط المطابقة المرتبطة بها أيضًا.`)) return
    await deleteInvoices(invoiceIds)
    setSelectedDeleteInvoiceIds(new Set())
  }

  const toggleDuplicateCandidate = (id: string) => {
    setKeptDuplicateIds(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const applyDuplicateDecisions = async () => {
    const candidates = duplicateGroups.flat()
    const candidateIds = new Set(candidates.map(candidate => candidate.id))
    const pendingIds = new Set(pendingImportedInvoices.map(invoice => invoice.id))
    const removedCandidateIds = new Set(Array.from(candidateIds).filter(id => !keptDuplicateIds.has(id)))
    const nextInvoices = data.invoices.filter(invoice =>
      !removedCandidateIds.has(invoice.id),
    )
    const keptImported = pendingImportedInvoices.filter(invoice =>
      pendingIds.has(invoice.id)
        && (!candidateIds.has(invoice.id) || keptDuplicateIds.has(invoice.id)),
    )
    const invoices = [...keptImported, ...nextInvoices]
    const invoiceIds = new Set(invoices.map(invoice => invoice.id))
    await save({
      ...data,
      invoices,
      links: data.links.filter(link => linkedInvoiceIds(link).every(id => invoiceIds.has(id))),
      pendingMatches: data.pendingMatches.filter(match => invoiceIds.has(match.invoiceId)),
    })
    setDuplicateDecisionsOpen(false)
    setDuplicateGroups([])
    setPendingImportedInvoices([])
    setKeptDuplicateIds(new Set())
  }

  const addSony = async () => {
    if (!sonyDraft.amount || !sonyDraft.date) return
    const row: SonySale = { id: createId(), date: sonyDraft.date, customer: sonyDraft.customer.trim(), card: normalizeCard(sonyDraft.card), amount: roundAmount(toAmount(sonyDraft.amount)), authorization: normalizeAuthorization(sonyDraft.authorization) }
    await save({ ...data, sony: [row, ...data.sony] })
    setSonyDraft({ date: localDateValue(), customer: "", card: "", amount: "", authorization: "" })
  }

  const addAuthorization = async () => {
    if (!authorizationDraft.amount || !authorizationDraft.date) return
    const row: Authorization = { id: createId(), date: authorizationDraft.date, authorization: normalizeAuthorization(authorizationDraft.authorization), card: normalizeCard(authorizationDraft.card), amount: roundAmount(toAmount(authorizationDraft.amount)), bankReference: authorizationDraft.bankReference.trim(), source: "bank", sourceLabel: "تفويض بنكي" }
    await save({ ...data, authorizations: [row, ...data.authorizations] })
    setAuthorizationDraft({ date: localDateValue(), authorization: "", card: "", amount: "", bankReference: "" })
  }

  const receiveAllPendingMerchantAuthorizations = async () => {
    const newRows = pendingMerchantAuthorizations.filter(pending =>
      !data.authorizations.some(existing =>
        existing.bankReference === pending.bankReference && existing.date === pending.date && existing.amount === pending.amount
      )
    )
    if (newRows.length) await save({ ...data, authorizations: [...newRows, ...data.authorizations] })
    await savePendingMerchantAuthorizations([])
  }

  const exportPendingMerchantAuthorizations = () => {
    const rows = pendingMerchantAuthorizations.map(row => ({
      التاريخ: row.date,
      رقم_التفويض: row.authorization,
      رقم_الفيزا: row.card,
      المبلغ: row.amount,
      البيان_البنكي: row.bankReference,
      المصدر: row.sourceLabel,
    }))
    const sheet = XLSX.utils.json_to_sheet(rows)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, sheet, "مشتريات عمولة التجار")
    XLSX.writeFile(workbook, `مشتريات-عمولة-تجار-${localDateValue()}.xlsx`)
  }

  const importSony = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const rows = await readWorkbook(file)
    if (!rows.length) return
    const headers = Object.keys(rows[0])
    const dateHeader = findHeader(headers, [/تاريخ/, /date/])
    const customerHeader = findHeader(headers, [/اسم.*زبون/, /زبون/, /customer/, /اسم\s*المتجر/])
    const cardHeader = findHeader(headers, [/رقم\s*(?:ال)?فيزا/, /رقم\s*البطاق/, /بطاق/, /card/])
    const amountHeader = findHeader(headers, [/مبلغ/, /amount/, /total/])
    const authorizationHeader = findHeader(headers, [/تفويض/, /authorization/, /auth/])
    const referenceHeader = findHeader(headers, [/رقم\s*التعريف/, /التعريف\s*والتسلسل/, /مرجع/, /reference/])
    if (!dateHeader || !customerHeader || !cardHeader || !amountHeader) {
      window.alert("لم أتعرف على أعمدة التاريخ أو اسم المتجر أو رقم الفيزا أو المبلغ في الملف. لم يتم استيراد أي حركة.")
      event.target.value = ""
      return
    }
    const imported: SonySale[] = rows.map(row => ({
      id: createId(), date: excelDate(dateHeader ? row[dateHeader] : ""), customer: String(customerHeader ? row[customerHeader] ?? "" : "").trim(),
      card: normalizeCard(cardHeader ? row[cardHeader] : ""), amount: roundAmount(toAmount(amountHeader ? row[amountHeader] : 0)),
      authorization: normalizeAuthorization(authorizationHeader ? row[authorizationHeader] : ""),
      bankReference: String(referenceHeader ? row[referenceHeader] ?? "" : "").trim(),
    })).filter(row => row.date && row.amount)
    const importKey = (row: SonySale) => row.bankReference
      ? `reference|${row.bankReference.trim()}`
      : `fallback|${row.date}|${normalizeAuthorization(row.authorization)}|${row.amount.toFixed(2)}`
    const existingByKey = new Map(data.sony.map(row => [importKey(row), row]))
    const newRows: SonySale[] = []
    for (const importedRow of imported) {
      const existing = existingByKey.get(importKey(importedRow))
      if (existing) {
        existingByKey.set(importKey(importedRow), {
          ...existing,
          ...importedRow,
          id: existing.id,
          customer: importedRow.customer || existing.customer,
          card: importedRow.card || existing.card,
        })
      } else {
        existingByKey.set(importKey(importedRow), importedRow)
        newRows.push(importedRow)
      }
    }
    const refreshedExisting = data.sony.map(row => existingByKey.get(importKey(row)) ?? row)
    await save({ ...data, sony: [...newRows, ...refreshedExisting] })
    event.target.value = ""
  }


  const importAuthorizations = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const rows = await readWorkbook(file)
    if (!rows.length) return
    const headers = Object.keys(rows[0])
    const dateHeader = findHeader(headers, [/تاريخ/, /date/])
    const authorizationHeader = findHeader(headers, [/تفويض/, /authorization/, /auth/, /رقم\s*العملية/, /عملية/])
    const cardHeader = findHeader(headers, [/بطاق/, /card/])
    const amountHeader = findHeader(headers, [/المبلغ/, /مبلغ/, /amount/, /total/, /إجمالي/])
    const referenceHeader = findHeader(headers, [/مرجع/, /reference/, /رقم.*بنك/, /بيان\s*القيد/, /البيان/, /بيان/])
    const typeHeader = findHeader(headers, [/تصنيف/, /نوع/, /النوع/, /بيان\s*العملية/])
    const imported: Authorization[] = rows.map(row => {
      const referenceText = String(referenceHeader ? row[referenceHeader] ?? "" : "").trim()
      const typeText = String(typeHeader ? row[typeHeader] ?? "" : "").trim()
      const rowText = Object.values(row).map(value => String(value ?? "")).join(" ")
      const authorizationCode = authorizationHeader ? row[authorizationHeader] : ""
      const authorization = extractAuthorizationCode(authorizationCode, referenceText, typeText)
      const merchantCommission = /عمول|مشتريات|تجار|commission|purchase/i.test(`${typeText} ${referenceText} ${rowText}`)
      const source: Authorization["source"] = merchantCommission ? "merchant_commission" : "bank"
      return {
        id: createId(), date: excelDate(dateHeader ? row[dateHeader] : ""),
        authorization, card: normalizeCard(cardHeader ? row[cardHeader] : ""),
        amount: roundAmount(toAmount(amountHeader ? row[amountHeader] : 0)),
        bankReference: referenceText,
        source,
        sourceLabel: merchantCommission ? "مشتريات عمولة تجار" : "تفويض بنكي",
      }
    }).filter(row => row.date && row.amount)
    await save({ ...data, authorizations: [...imported, ...data.authorizations] })
    event.target.value = ""
  }

  const toggleSelectedId = (setState: Dispatch<SetStateAction<Set<string>>>, id: string) => {
    setState(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const addLink = async () => {
    if (selectedPendingMatchId) return
    if (!selectedInvoiceIds.size || !selectedSonyIds.size) return
    const alreadyLinkedInvoiceIds = new Set(data.links.flatMap(linkedInvoiceIds))
    const linkedSonyIds = new Set(data.links.map(link => link.sonyId))
    const linkedAuthorizationIds = new Set(data.links.map(link => link.authorizationId).filter((id): id is string => !!id))
    const pendingInvoiceIds = new Set(data.pendingMatches.map(match => match.invoiceId))
    const pendingSonyIds = new Set(data.pendingMatches.map(match => match.sonyId))
    const pendingAuthorizationIds = new Set(data.pendingMatches.map(match => match.authorizationId))
    const invoices = data.invoices.filter(row => selectedInvoiceIds.has(row.id) && !alreadyLinkedInvoiceIds.has(row.id) && !pendingInvoiceIds.has(row.id))
    const sonyRows = data.sony.filter(row => selectedSonyIds.has(row.id) && !linkedSonyIds.has(row.id) && !pendingSonyIds.has(row.id))
    const authorizationRows = data.authorizations.filter(row => selectedAuthorizationIds.has(row.id) && !linkedAuthorizationIds.has(row.id) && !pendingAuthorizationIds.has(row.id))
    const links: VisaLink[] = []

    if (invoices.length > 1) {
      if (sonyRows.length !== 1 || authorizationRows.length > 1) {
        window.alert("لربط عدة فواتير معاً، اختر سوني واحدة وتفويضاً واحداً كحد أقصى.")
        return
      }
      const sony = sonyRows[0]
      if (invoices.some(invoice => normalizeCard(invoice.card) !== normalizeCard(sony.card))) {
        window.alert("يجب أن تحمل جميع الفواتير المختارة رقم الفيزا نفسه الموجود في سوني كاشير.")
        return
      }
      const authorization = authorizationRows[0]
      links.push({
        id: createId(),
        invoiceId: invoices[0].id,
        invoiceIds: invoices.map(invoice => invoice.id),
        sonyId: sony.id,
        authorizationId: authorization?.id,
        createdAt: new Date().toISOString(),
        confirmedDate: authorization?.date,
      })
    } else {
      const existingKeys = new Set(data.links.map(link => `${link.invoiceId}|${link.sonyId}|${link.authorizationId ?? ""}`))
      for (let index = 0; index < sonyRows.length; index += 1) {
        const sony = sonyRows[index]
        const invoice = invoices[0]
        if (!invoice) continue
        const authorization = authorizationRows.length === 1
          ? authorizationRows[0]
          : authorizationRows[index]
        const key = `${invoice.id}|${sony.id}|${authorization?.id ?? ""}`
        if (existingKeys.has(key)) continue
        existingKeys.add(key)
        links.push({
          id: createId(),
          invoiceId: invoice.id,
          sonyId: sony.id,
          authorizationId: authorization?.id,
          createdAt: new Date().toISOString(),
          confirmedDate: authorization?.date,
        })
      }
    }

    if (!links.length) return
    await save({ ...data, links: [...data.links, ...links] })
    setSelectedInvoiceIds(new Set())
    setSelectedSonyIds(new Set())
    setSelectedAuthorizationIds(new Set())
  }

  const attachAuthorizationToSelectedLink = async () => {
    if (!selectedLinkForAuthorizationId || selectedAuthorizationIds.size !== 1) return
    const authorizationId = Array.from(selectedAuthorizationIds)[0]
    const authorization = data.authorizations.find(row => row.id === authorizationId)
    if (!authorization) return
    const usedAuthorizationIds = new Set(data.links
      .filter(link => link.id !== selectedLinkForAuthorizationId && link.authorizationId)
      .map(link => link.authorizationId))
    if (usedAuthorizationIds.has(authorizationId)) return

    const nextLinks = data.links.map(link => link.id === selectedLinkForAuthorizationId
      ? { ...link, authorizationId, confirmedDate: authorization.date }
      : link)
    await save({ ...data, links: nextLinks })
    setSelectedLinkForAuthorizationId("")
    setSelectedAuthorizationIds(new Set())
  }

  const removeLink = async (linkId: string) => {
    await save({ ...data, links: data.links.filter(link => link.id !== linkId) })
  }

  const autoLink = async () => {
    const usedInvoiceIds = new Set([
      ...data.links.flatMap(linkedInvoiceIds),
      ...data.pendingMatches.map(match => match.invoiceId),
    ])
    const usedSonyIds = new Set([
      ...data.links.map(link => link.sonyId),
      ...data.pendingMatches.map(match => match.sonyId),
    ])
    const usedAuthorizationIds = new Set([
      ...data.links.map(link => link.authorizationId).filter((id): id is string => !!id),
      ...data.pendingMatches.map(match => match.authorizationId),
    ])
    const proposals: PendingVisaMatch[] = []
    for (const invoice of data.invoices) {
      if (usedInvoiceIds.has(invoice.id)) continue
      const sony = data.sony.find(row =>
        !usedSonyIds.has(row.id)
        && normalizeCard(row.card) === normalizeCard(invoice.card)
        && Math.abs(row.amount - invoice.amount) < 0.005
      )
      if (!sony) continue
      const authorization = data.authorizations.find(row => {
        const code = extractAuthorizationCode(row.authorization, row.bankReference)
        const merchantCommission = row.source === "merchant_commission"
          || /مشتريات|عمول|تجار|commission|purchase/i.test(row.bankReference)
        return !usedAuthorizationIds.has(row.id)
          && merchantCommission
          && !!sony.authorization
          && code === normalizeAuthorization(sony.authorization)
          && Math.abs(row.amount - invoice.amount) < 0.005
      })
      if (!authorization) continue
      proposals.push({
        id: createId(),
        invoiceId: invoice.id,
        sonyId: sony.id,
        authorizationId: authorization.id,
        createdAt: new Date().toISOString(),
      })
      usedInvoiceIds.add(invoice.id)
      usedSonyIds.add(sony.id)
      usedAuthorizationIds.add(authorization.id)
    }
    if (proposals.length) {
      await save({ ...data, pendingMatches: [...data.pendingMatches, ...proposals] })
      setAutoMatchNotice(`تم تجهيز ${proposals.length} اقتراحاً في قائمة «بحاجة إلى تأكيدك».`)
      setTab("pending")
    } else {
      setAutoMatchNotice("لم أجد تطابقاً كاملاً جديداً. يلزم تطابق رقم الفيزا والمبلغ ورقم التفويض ومبلغ حركة عمولة التجار.")
    }
  }

  const approvePendingMatch = async (matchId: string) => {
    const match = data.pendingMatches.find(row => row.id === matchId)
    if (!match) return
    const authorization = data.authorizations.find(row => row.id === match.authorizationId)
    const link: VisaLink = {
      id: createId(),
      invoiceId: match.invoiceId,
      sonyId: match.sonyId,
      authorizationId: match.authorizationId,
      createdAt: new Date().toISOString(),
      confirmedDate: authorization?.date,
    }
    await save({
      ...data,
      links: [...data.links, link],
      pendingMatches: data.pendingMatches.filter(row => row.id !== matchId),
    })
    if (selectedPendingMatchId === matchId) {
      setSelectedPendingMatchId("")
      setSelectedInvoiceIds(new Set())
      setSelectedSonyIds(new Set())
      setSelectedAuthorizationIds(new Set())
    }
    setAutoMatchNotice("")
  }

  const rejectPendingMatch = async (matchId: string) => {
    await save({ ...data, pendingMatches: data.pendingMatches.filter(row => row.id !== matchId) })
    if (selectedPendingMatchId === matchId) {
      setSelectedPendingMatchId("")
      setSelectedInvoiceIds(new Set())
      setSelectedSonyIds(new Set())
      setSelectedAuthorizationIds(new Set())
    }
    setAutoMatchNotice("")
  }

  const startReplacingPendingMatch = (match: PendingVisaMatch) => {
    setSelectedPendingMatchId(match.id)
    setSelectedInvoiceIds(new Set([match.invoiceId]))
    setSelectedSonyIds(new Set([match.sonyId]))
    setSelectedAuthorizationIds(new Set([match.authorizationId]))
    setTab("matched")
  }

  const replacePendingMatch = async () => {
    const current = data.pendingMatches.find(row => row.id === selectedPendingMatchId)
    if (!current || selectedInvoiceIds.size !== 1 || selectedSonyIds.size !== 1 || selectedAuthorizationIds.size !== 1) return
    const invoiceId = Array.from(selectedInvoiceIds)[0]
    const sonyId = Array.from(selectedSonyIds)[0]
    const authorizationId = Array.from(selectedAuthorizationIds)[0]
    const invoice = data.invoices.find(row => row.id === invoiceId)
    const sony = data.sony.find(row => row.id === sonyId)
    const authorization = data.authorizations.find(row => row.id === authorizationId)
    if (!invoice || !sony || !authorization
      || normalizeCard(invoice.card) !== normalizeCard(sony.card)
      || Math.abs(invoice.amount - sony.amount) >= 0.005
      || Math.abs(invoice.amount - authorization.amount) >= 0.005) {
      window.alert("لا يمكن استبدال الاقتراح: يجب أن يتطابق رقم الفيزا والمبلغ بين الفاتورة وسوني، وأن يساوي مبلغ التفويض مبلغ الفاتورة.")
      return
    }
    const authorizationCode = extractAuthorizationCode(authorization.authorization, authorization.bankReference)
    if (!sony.authorization || authorizationCode !== normalizeAuthorization(sony.authorization)) {
      window.alert("رقم التفويض في الحركة البنكية لا يطابق رقم التفويض المسجل في سوني كاشير.")
      return
    }
    const nextMatches = data.pendingMatches.map(match => match.id === current.id
      ? { ...match, invoiceId, sonyId, authorizationId }
      : match)
    await save({ ...data, pendingMatches: nextMatches })
    setSelectedPendingMatchId("")
    setSelectedInvoiceIds(new Set())
    setSelectedSonyIds(new Set())
    setSelectedAuthorizationIds(new Set())
    setAutoMatchNotice("تم تحديث الاقتراح، وما زال بحاجة إلى تأكيدك.")
    setTab("pending")
  }

  const exportExcel = () => {
    const rows: Record<string, string | number>[] = []
    const exportedInvoiceIds = new Set<string>()
    for (const invoice of filteredInvoices) {
      if (exportedInvoiceIds.has(invoice.id)) continue
      const group = linkGroups.find(row => row.invoiceIds.includes(invoice.id))
      if (!group) {
        exportedInvoiceIds.add(invoice.id)
        rows.push({
          رقم_الفاتورة: invoice.number,
          التاريخ: invoice.date,
          الزبون: invoice.customer,
          رقم_البطاقة: invoice.card,
          المبلغ: invoice.amount,
          مبلغ_السوني: 0,
          مبلغ_التفويض: 0,
          الحالة: "غير مؤكد",
          تاريخ_التفويض: "",
          فرق_السوني_عن_الفواتير: 0,
          فرق_التفويض_عن_الفواتير: 0,
          ملاحظة_الفروقات: "",
        })
        continue
      }

      const groupInvoiceIds = new Set(group.invoiceIds)
      const groupInvoices = data.invoices.filter(row => groupInvoiceIds.has(row.id))
      const groupLinks = group.links
      const sonyAmount = roundAmount(Array.from(new Set(groupLinks.map(link => link.sonyId)))
        .reduce((sum, sonyId) => sum + (sonyById.get(sonyId)?.amount ?? 0), 0))
      const authorizationAmount = roundAmount(Array.from(new Set(groupLinks.map(link => link.authorizationId).filter((id): id is string => !!id)))
        .reduce((sum, authorizationId) => sum + (authorizationById.get(authorizationId)?.amount ?? 0), 0))
      const invoiceAmount = roundAmount(groupInvoices.reduce((sum, row) => sum + row.amount, 0))
      const sonyDifference = roundAmount(sonyAmount - invoiceAmount)
      const authorizationDifference = roundAmount(authorizationAmount - invoiceAmount)
      const notes = [
        sonyDifference < -0.005 ? `السوني ناقص بمقدار ${formatAmount(Math.abs(sonyDifference))}` : sonyDifference > 0.005 ? `السوني زائد بمقدار ${formatAmount(sonyDifference)}` : "",
        authorizationDifference < -0.005 ? `التفويض ناقص بمقدار ${formatAmount(Math.abs(authorizationDifference))}` : authorizationDifference > 0.005 ? `التفويض زائد بمقدار ${formatAmount(authorizationDifference)}` : "",
      ].filter(Boolean)
      const status = groupInvoices.length > 0 && groupInvoices.every(row => invoiceStatus(row) === "confirmed")
        ? "مؤكد كامل"
        : sonyAmount > 0 || authorizationAmount > 0 ? "جزئي" : "غير مؤكد"
      const authorizationDates = Array.from(new Set(groupLinks
        .map(link => link.authorizationId ? authorizationById.get(link.authorizationId)?.date : "")
        .filter((date): date is string => !!date)))

      rows.push({
        رقم_الفاتورة: groupInvoices.map(row => row.number).join(" + "),
        التاريخ: Array.from(new Set(groupInvoices.map(row => row.date))).join("، "),
        الزبون: Array.from(new Set(groupInvoices.map(row => row.customer).filter(Boolean))).join("، "),
        رقم_البطاقة: Array.from(new Set(groupInvoices.map(row => row.card).filter(Boolean))).join("، "),
        المبلغ: invoiceAmount,
        مبلغ_السوني: sonyAmount,
        مبلغ_التفويض: authorizationAmount,
        الحالة: status,
        تاريخ_التفويض: authorizationDates.join("، "),
        فرق_السوني_عن_الفواتير: sonyDifference,
        فرق_التفويض_عن_الفواتير: authorizationDifference,
        ملاحظة_الفروقات: notes.join("؛ "),
      })
      groupInvoiceIds.forEach(id => exportedInvoiceIds.add(id))
    }
    const sheet = XLSX.utils.json_to_sheet(rows)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, sheet, "مطابقة الفيزا")
    XLSX.writeFile(workbook, `مطابقة-فيزا-${localDateValue()}.xlsx`)
  }

  if (loading) return <div className="p-6 text-sm text-slate-500">جاري تحميل مطابقة الفيزا...</div>

  return (
    <div className="min-h-full bg-slate-50 p-4 md:p-6" dir="rtl">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><CreditCard className="h-7 w-7 text-cyan-700" />مطابقة الفيزا</h1>
            <p className="mt-1 text-sm text-slate-500">ربط الفاتورة مع سوني كاشير والتفويض البنكي مع حفظ السجلات الجزئية</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onBack} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"><ArrowRight className="h-4 w-4" />العودة للصفحة الرئيسية</button>
            <button type="button" onClick={exportExcel} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"><Download className="h-4 w-4" />تنزيل Excel</button>
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2">
          {([["invoices", "فواتير"], ["sony", "سوني كاشير"], ["authorizations", "التفويضات"], ["matched", "المطابقة"], ["pending", `بحاجة إلى تأكيدك${data.pendingMatches.length ? ` (${data.pendingMatches.length})` : ""}`], ["confirmed", "المؤكدة"], ["totals", "الإجماليات"]] as const).map(([id, label]) =>
            <button key={id} type="button" onClick={() => setTab(id)} className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold ${tab === id ? "bg-cyan-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</button>
          )}
        </div>

        {tab === "totals" && (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-5"><div className="text-sm text-slate-500">إجمالي الفواتير</div><div className="mt-2 text-2xl font-bold text-slate-900">{formatAmount(totals.invoiceTotal)}</div><div className="mt-1 text-xs text-slate-400">{totals.invoiceRows} فاتورة</div></div>
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5"><div className="text-sm text-emerald-700">المؤكد بالكامل</div><div className="mt-2 text-2xl font-bold text-emerald-800">{formatAmount(totals.confirmedTotal)}</div><div className="mt-1 text-xs text-emerald-600">{totals.confirmedRows} فاتورة</div></div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5"><div className="text-sm text-amber-700">التطابق الجزئي</div><div className="mt-2 text-2xl font-bold text-amber-800">{formatAmount(totals.partialTotal)}</div><div className="mt-1 text-xs text-amber-600">{totals.partialRows} فاتورة</div></div>
              <div className="rounded-2xl border border-red-200 bg-red-50 p-5"><div className="text-sm text-red-700">غير المؤكد</div><div className="mt-2 text-2xl font-bold text-red-800">{formatAmount(totals.unconfirmedTotal)}</div></div>
            </div>
            <div className="space-y-2">
              <h3 className="font-bold text-slate-800">فروقات المبالغ في المطابقات المكتملة</h3>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><div className="text-xs text-amber-700">زيادة السوني عن الفواتير</div><div className="mt-2 text-xl font-bold text-amber-800">{formatAmount(totals.differences.sonyExcess)}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs text-slate-600">نقص السوني عن الفواتير</div><div className="mt-2 text-xl font-bold text-slate-800">{formatAmount(totals.differences.sonyShort)}</div></div>
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><div className="text-xs text-amber-700">زيادة التفويض عن الفواتير</div><div className="mt-2 text-xl font-bold text-amber-800">{formatAmount(totals.differences.authorizationExcess)}</div></div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs text-slate-600">نقص التفويض عن الفواتير</div><div className="mt-2 text-xl font-bold text-slate-800">{formatAmount(totals.differences.authorizationShort)}</div></div>
              </div>
            </div>
            <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-4">
              <label className="text-xs text-slate-500">من تاريخ الفاتورة<input type="date" className={INPUT_CLASS} value={invoiceDateFrom} onChange={event => setInvoiceDateFrom(event.target.value)} /></label>
              <label className="text-xs text-slate-500">إلى تاريخ الفاتورة<input type="date" className={INPUT_CLASS} value={invoiceDateTo} onChange={event => setInvoiceDateTo(event.target.value)} /></label>
              <label className="text-xs text-slate-500">من تاريخ التأكيد<input type="date" className={INPUT_CLASS} value={confirmedDateFrom} onChange={event => setConfirmedDateFrom(event.target.value)} /></label>
              <label className="text-xs text-slate-500">إلى تاريخ التأكيد<input type="date" className={INPUT_CLASS} value={confirmedDateTo} onChange={event => setConfirmedDateTo(event.target.value)} /></label>
            </div>
            <TableShell headers={["تاريخ وصول التفويض", "عدد الفواتير المؤكدة", "المبلغ المؤكد"]}>
              {totals.confirmedByDate.map(item =>
                <tr key={item.date}>
                  <td className="whitespace-nowrap px-3 py-3 font-semibold">{item.date}</td>
                  <td className="whitespace-nowrap px-3 py-3">{item.count}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-bold text-emerald-700">{formatAmount(item.amount)}</td>
                </tr>
              )}
              {!totals.confirmedByDate.length && <tr><td colSpan={3} className="px-3 py-10 text-center text-slate-400">لا توجد مطابقتات مؤكدة في هذه الفترة</td></tr>}
            </TableShell>
          </div>
        )}

        {tab === "invoices" && (
          <div className="space-y-3">
            {data.invoices.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {selectedDeleteInvoiceIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => void deleteSelectedInvoices()}
                    className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-bold text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="h-4 w-4" />حذف المحدد ({selectedDeleteInvoiceIds.size.toLocaleString("ar")})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("هل تريد حذف جميع الفواتير؟ سيتم حذف روابط مطابقة مرتبطة بها كذلك.")) {
                      void save({ ...data, invoices: [], links: [], pendingMatches: [] })
                      setSelectedDeleteInvoiceIds(new Set())
                    }
                  }}
                  className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-bold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-4 w-4" />حذف جميع الفواتير
                </button>
              </div>
            )}
            <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 font-bold text-slate-800">إضافة فاتورة</h2>
              <div className="space-y-2">
                <input className={INPUT_CLASS} placeholder="رقم الفاتورة" value={invoiceDraft.number} onChange={event => setInvoiceDraft({ ...invoiceDraft, number: event.target.value })} />
                <input type="date" className={INPUT_CLASS} value={invoiceDraft.date} onChange={event => setInvoiceDraft({ ...invoiceDraft, date: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="اسم الزبون" value={invoiceDraft.customer} onChange={event => setInvoiceDraft({ ...invoiceDraft, customer: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="رقم البطاقة" value={invoiceDraft.card} onChange={event => setInvoiceDraft({ ...invoiceDraft, card: event.target.value })} />
                <input type="number" min="0" step="0.01" className={INPUT_CLASS} placeholder="المبلغ" value={invoiceDraft.amount} onChange={event => setInvoiceDraft({ ...invoiceDraft, amount: event.target.value })} />
                <button type="button" onClick={addInvoice} className="w-full rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-cyan-800">حفظ الفاتورة</button>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-300 px-4 py-3 text-sm font-semibold text-cyan-700 hover:bg-cyan-50">
                  <Upload className="h-4 w-4" />رفع ملف فواتير حساب الأستاذ
                  <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={importInvoices} />
                </label>
              </div>
            </div>
            <InvoiceTable data={data} filteredInvoices={filteredInvoices} sonyById={sonyById} authorizationById={authorizationById} invoiceStatus={invoiceStatus} invoiceConfirmedDate={invoiceConfirmedDate} search={search} setSearch={setSearch} dateFrom={invoiceDateFrom} setDateFrom={setInvoiceDateFrom} dateTo={invoiceDateTo} setDateTo={setInvoiceDateTo} statusFilter={invoiceStatusFilter} setStatusFilter={setInvoiceStatusFilter} selectedDeleteInvoiceIds={selectedDeleteInvoiceIds} onToggleDeleteSelection={id => toggleSelectedId(setSelectedDeleteInvoiceIds, id)} onDelete={id => deleteInvoices(new Set([id]))} />
          </div>
          </div>
        )}

        {tab === "sony" && (
          <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 font-bold text-slate-800">سوني كاشير</h2>
              <div className="space-y-2">
                <input type="date" className={INPUT_CLASS} value={sonyDraft.date} onChange={event => setSonyDraft({ ...sonyDraft, date: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="اسم الزبون" value={sonyDraft.customer} onChange={event => setSonyDraft({ ...sonyDraft, customer: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="رقم البطاقة" value={sonyDraft.card} onChange={event => setSonyDraft({ ...sonyDraft, card: event.target.value })} />
                <input type="number" min="0" step="0.01" className={INPUT_CLASS} placeholder="المبلغ" value={sonyDraft.amount} onChange={event => setSonyDraft({ ...sonyDraft, amount: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="رقم التفويض" value={sonyDraft.authorization} onChange={event => setSonyDraft({ ...sonyDraft, authorization: event.target.value })} />
                <button type="button" onClick={addSony} className="w-full rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-cyan-800">حفظ سوني كاشير</button>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-300 px-4 py-3 text-sm font-semibold text-cyan-700 hover:bg-cyan-50">
                  <Upload className="h-4 w-4" />استيراد ملف Excel
                  <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={importSony} />
                </label>
              </div>
            </div>
            <div className="space-y-3">
              <AmountSearchControls
                search={sonySearch} onSearch={setSonySearch}
                min={sonyMinAmount} onMin={setSonyMinAmount}
                max={sonyMaxAmount} onMax={setSonyMaxAmount}
                sort={sonySort} onSort={setSonySort}
              />
              {data.sony.length > 0 && <div className="flex justify-end"><button type="button" onClick={() => {
                if (window.confirm("هل تريد حذف جميع حركات سوني كاشير؟ سيتم فك روابط المطابقة المرتبطة بها.")) {
                  void save({ ...data, sony: [], links: data.links.filter(link => !data.sony.some(row => row.id === link.sonyId)), pendingMatches: [] })
                }
              }} className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-bold text-red-700 hover:bg-red-100"><Trash2 className="h-4 w-4" />حذف جميع حركات سوني</button></div>}
              <SonyTable rows={visibleSonyRows} onDelete={async id => save({ ...data, sony: data.sony.filter(row => row.id !== id), links: data.links.filter(link => link.sonyId !== id), pendingMatches: data.pendingMatches.filter(match => match.sonyId !== id) })} />
            </div>
          </div>
        )}

        {tab === "authorizations" && (
          <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 font-bold text-slate-800">التفويضات البنكية</h2>
              <div className="space-y-2">
                <input type="date" className={INPUT_CLASS} value={authorizationDraft.date} onChange={event => setAuthorizationDraft({ ...authorizationDraft, date: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="رقم التفويض" value={authorizationDraft.authorization} onChange={event => setAuthorizationDraft({ ...authorizationDraft, authorization: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="رقم البطاقة" value={authorizationDraft.card} onChange={event => setAuthorizationDraft({ ...authorizationDraft, card: event.target.value })} />
                <input type="number" min="0" step="0.01" className={INPUT_CLASS} placeholder="المبلغ" value={authorizationDraft.amount} onChange={event => setAuthorizationDraft({ ...authorizationDraft, amount: event.target.value })} />
                <input className={INPUT_CLASS} placeholder="مرجع البنك" value={authorizationDraft.bankReference} onChange={event => setAuthorizationDraft({ ...authorizationDraft, bankReference: event.target.value })} />
                <button type="button" onClick={addAuthorization} className="w-full rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-cyan-800">حفظ التفويض</button>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-300 px-4 py-3 text-sm font-semibold text-cyan-700 hover:bg-cyan-50">
                  <Upload className="h-4 w-4" />استيراد كشف التفويضات أو عمولات التجار
                  <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={importAuthorizations} />
                </label>
              </div>
            </div>
            <div className="space-y-3">
              {pendingMerchantAuthorizations.length > 0 && (
                <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div><h3 className="font-bold text-amber-900">حركات عمولة تجار بانتظار الاستقبال</h3><p className="text-sm text-amber-800">{pendingMerchantAuthorizations.length} حركة أُرسلت من معلّقات البنك</p></div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={exportPendingMerchantAuthorizations} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-800">تنزيل Excel</button>
                      <button type="button" onClick={() => void receiveAllPendingMerchantAuthorizations()} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white">استقبال الكل</button>
                      <button type="button" onClick={() => void savePendingMerchantAuthorizations([])} className="rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white">رفض الكل</button>
                    </div>
                  </div>
                  <TableShell headers={["التاريخ", "رقم التفويض", "المبلغ", "البيان", ""]}>
                    {pendingMerchantAuthorizations.map(row =>
                      <tr key={row.id}>
                        <td className="whitespace-nowrap px-3 py-3">{row.date}</td>
                        <td className="whitespace-nowrap px-3 py-3 font-semibold">{row.authorization || "-"}</td>
                        <td className="whitespace-nowrap px-3 py-3">{formatAmount(row.amount)}</td>
                        <td className="px-3 py-3">{row.bankReference}</td>
                        <td className="whitespace-nowrap px-3 py-3">
                          <button type="button" onClick={() => void receivePendingMerchantAuthorization(row)} className="ml-1 rounded-lg bg-emerald-100 px-2.5 py-1.5 text-xs font-bold text-emerald-800">استقبال</button>
                          <button type="button" onClick={() => void rejectPendingMerchantAuthorization(row.id)} className="rounded-lg bg-red-100 px-2.5 py-1.5 text-xs font-bold text-red-800">رفض</button>
                        </td>
                      </tr>
                    )}
                  </TableShell>
                </div>
              )}
              <AmountSearchControls
                search={authorizationSearch} onSearch={setAuthorizationSearch}
                min={authorizationMinAmount} onMin={setAuthorizationMinAmount}
                max={authorizationMaxAmount} onMax={setAuthorizationMaxAmount}
                sort={authorizationSort} onSort={setAuthorizationSort}
              />
              {data.authorizations.length > 0 && <div className="flex justify-end"><button type="button" onClick={() => {
                if (window.confirm("هل تريد حذف جميع التفويضات؟ سيتم فك روابط المطابقة المرتبطة بها.")) {
                  void save({ ...data, authorizations: [], links: data.links.filter(link => !data.authorizations.some(row => row.id === link.authorizationId)), pendingMatches: [] })
                }
              }} className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-bold text-red-700 hover:bg-red-100"><Trash2 className="h-4 w-4" />حذف جميع التفويضات</button></div>}
              <AuthorizationTable rows={visibleAuthorizationRows} onDelete={async id => save({ ...data, authorizations: data.authorizations.filter(row => row.id !== id), links: data.links.filter(link => link.authorizationId !== id), pendingMatches: data.pendingMatches.filter(match => match.authorizationId !== id) })} />
            </div>
          </div>
        )}

        {tab === "matched" && (
          <div className="space-y-4">
            <div className="space-y-2">
              <h2 className="font-bold text-slate-800">المطابقات الجزئية</h2>
              <LinkTable data={data} links={incompleteLinks} invoiceStatus={invoiceStatus} sonyById={sonyById} authorizationById={authorizationById} selectedLinkId={selectedLinkForAuthorizationId} onSelectForAuthorization={setSelectedLinkForAuthorizationId} onRemove={removeLink} emptyMessage="لا توجد مطابقات جزئية؛ المطابقات المكتملة موجودة في قائمة المؤكدة." />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-sm text-slate-600">
                المحدد: {selectedInvoiceIds.size} فاتورة، {selectedSonyIds.size} سوني، {selectedAuthorizationIds.size} تفويض
                {selectedInvoiceIds.size > 1 && <span className="mr-2 text-cyan-800">— للربط المتعدد اختر سوني واحدة وتفويضاً واحداً؛ تظهر فروقات المبلغ في Excel.</span>}
                {selectedLinkForAuthorizationId && <span className="mr-2 font-semibold text-amber-700">— اختر تفويضاً لإضافته إلى الربط الجزئي المحدد</span>}
              </div>
              <div className="flex gap-2">
                {selectedPendingMatchId && <>
                  <button type="button" onClick={() => void replacePendingMatch()} className="flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-bold text-white"><Link2 className="h-4 w-4" />حفظ الاستبدال</button>
                  <button type="button" onClick={() => { setSelectedPendingMatchId(""); setSelectedInvoiceIds(new Set()); setSelectedSonyIds(new Set()); setSelectedAuthorizationIds(new Set()) }} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">إلغاء الاستبدال</button>
                </>}
                {selectedLinkForAuthorizationId && <>
                  <button type="button" disabled={selectedAuthorizationIds.size !== 1} onClick={() => void attachAuthorizationToSelectedLink()} className="flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"><Link2 className="h-4 w-4" />ربط التفويض بالمطابقة المحددة</button>
                  <button type="button" onClick={() => setSelectedLinkForAuthorizationId("")} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">إلغاء اختيار الربط</button>
                </>}
                <button type="button" disabled={!!selectedPendingMatchId || !selectedInvoiceIds.size || !selectedSonyIds.size} onClick={addLink} className="flex items-center justify-center gap-2 rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"><Link2 className="h-4 w-4" />{selectedInvoiceIds.size > 1 ? "ربط الفواتير مع سوني" : "ربط الفاتورة مع سوني"}</button>
                <button type="button" disabled={!!selectedPendingMatchId} onClick={autoLink} className="flex items-center justify-center gap-2 rounded-xl border border-cyan-300 px-4 py-2.5 text-sm font-bold text-cyan-700 hover:bg-cyan-50 disabled:opacity-40"><Search className="h-4 w-4" />اقتراح المطابقة الآلية</button>
              </div>
            </div>
            {autoMatchNotice && <p role="status" className="rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm text-cyan-900">{autoMatchNotice}</p>}
            <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="grid gap-4 xl:grid-cols-3">
              <div className="min-w-0 space-y-2">
              <h3 className="px-1 font-bold text-slate-800">الفواتير</h3>
              <AmountSearchControls search={matchInvoiceSearch} onSearch={setMatchInvoiceSearch} min={matchInvoiceMin} onMin={setMatchInvoiceMin} max={matchInvoiceMax} onMax={setMatchInvoiceMax} sort={matchInvoiceSort} onSort={setMatchInvoiceSort} />
              <TableShell headers={["", "رقم الفيزا", "المبلغ"]}>
                {selectableMatchInvoices.map(invoice => (
                  <tr key={invoice.id} className={selectedInvoiceIds.has(invoice.id) ? "bg-cyan-50" : ""}>
                    <td className="px-3 py-3"><input type="checkbox" checked={selectedInvoiceIds.has(invoice.id)} onChange={() => toggleSelectedId(setSelectedInvoiceIds, invoice.id)} className="h-4 w-4" /></td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono font-semibold">
                      <button type="button" onClick={() => setInvoiceDetails(invoice)} className="text-cyan-800 underline decoration-dotted underline-offset-4 hover:text-cyan-950" title="عرض اسم الزبون ورقم الفاتورة">{invoice.card || "-"}</button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold">{formatAmount(invoice.amount)}</td>
                  </tr>
                ))}
                {!selectableMatchInvoices.length && <tr><td colSpan={3} className="px-3 py-10 text-center text-slate-400">لا توجد فواتير غير مطابقة للعرض</td></tr>}
              </TableShell>
              </div>
              <div className="min-w-0 space-y-2">
              <h3 className="px-1 font-bold text-slate-800">سوني كاشير</h3>
              <AmountSearchControls search={matchSonySearch} onSearch={setMatchSonySearch} min={matchSonyMin} onMin={setMatchSonyMin} max={matchSonyMax} onMax={setMatchSonyMax} sort={matchSonySort} onSort={setMatchSonySort} />
              <TableShell headers={["", "التاريخ", "رقم الفيزا", "المبلغ", "التفويض"]}>
                {selectableMatchSony.map(row => (
                  <tr key={row.id} className={selectedSonyIds.has(row.id) ? "bg-cyan-50" : ""}>
                    <td className="px-3 py-3"><input type="checkbox" checked={selectedSonyIds.has(row.id)} onChange={() => toggleSelectedId(setSelectedSonyIds, row.id)} className="h-4 w-4" /></td>
                    <td className="whitespace-nowrap px-3 py-3">{row.date}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono">{row.card || "-"}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold">{formatAmount(row.amount)}</td>
                    <td className="whitespace-nowrap px-3 py-3">{row.authorization || "-"}</td>
                  </tr>
                ))}
                {!selectableMatchSony.length && <tr><td colSpan={5} className="px-3 py-10 text-center text-slate-400">لا توجد حركات سوني غير مطابقة للعرض</td></tr>}
              </TableShell>
              </div>
              <div className="min-w-0 space-y-2">
              <h3 className="px-1 font-bold text-slate-800">مشتريات عمولة تجار / التفويض البنكي</h3>
              <AmountSearchControls search={matchAuthorizationSearch} onSearch={setMatchAuthorizationSearch} min={matchAuthorizationMin} onMin={setMatchAuthorizationMin} max={matchAuthorizationMax} onMax={setMatchAuthorizationMax} sort={matchAuthorizationSort} onSort={setMatchAuthorizationSort} />
              <TableShell headers={["", "التاريخ", "التفويض", "المبلغ"]}>
                {selectableMatchAuthorizations.map(row => (
                  <tr key={row.id} className={selectedAuthorizationIds.has(row.id) ? "bg-cyan-50" : ""}>
                    <td className="px-3 py-3"><input type="checkbox" checked={selectedAuthorizationIds.has(row.id)} onChange={() => toggleSelectedId(setSelectedAuthorizationIds, row.id)} className="h-4 w-4" /></td>
                    <td className="whitespace-nowrap px-3 py-3">{row.date}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold">{row.authorization || "-"}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold">{formatAmount(row.amount)}</td>
                  </tr>
                ))}
                {!selectableMatchAuthorizations.length && <tr><td colSpan={4} className="px-3 py-10 text-center text-slate-400">لا توجد تفويضات غير مطابقة للعرض</td></tr>}
              </TableShell>
              </div>
            </div>
            </div>
          </div>
        )}

        {tab === "pending" && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <h2 className="font-bold text-amber-900">مطابقات بحاجة إلى تأكيدك</h2>
              <p className="mt-1 text-sm text-amber-800">راجع كل اقتراح واعتمده أو ارفضه أو استبدل عناصره. لا يدخل أي اقتراح في المؤكدة قبل الاعتماد.</p>
            </div>
            {autoMatchNotice && <p role="status" className="rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm text-cyan-900">{autoMatchNotice}</p>}
            <MatchFiltersPanel
              search={pendingSearch} onSearch={setPendingSearch}
              dateFrom={pendingDateFrom} onDateFrom={setPendingDateFrom}
              dateTo={pendingDateTo} onDateTo={setPendingDateTo}
              minAmount={pendingMinAmount} onMinAmount={setPendingMinAmount}
              maxAmount={pendingMaxAmount} onMaxAmount={setPendingMaxAmount}
              resultCount={visiblePendingMatches.length} totalCount={data.pendingMatches.length}
              invalid={!!pendingFiltersInvalid}
              onReset={() => { setPendingSearch(""); setPendingDateFrom(""); setPendingDateTo(""); setPendingMinAmount(""); setPendingMaxAmount("") }}
            />
            <TableShell headers={["رقم الفيزا", "الزبون", "التاريخ", "الفاتورة", "سوني كاشير", "رقم التفويض البنكي", "المبلغ", "الإجراء"]}>
              {visiblePendingMatches.map(match => {
                const invoice = data.invoices.find(row => row.id === match.invoiceId)
                const sony = data.sony.find(row => row.id === match.sonyId)
                const authorization = data.authorizations.find(row => row.id === match.authorizationId)
                const dates = Array.from(new Set([invoice?.date, sony?.date, authorization?.date].filter((date): date is string => !!date)))
                return (
                  <tr key={match.id} className="bg-amber-50/60">
                    <td className="whitespace-nowrap px-3 py-3 font-mono font-semibold">{invoice?.card || "-"}</td>
                    <td className="px-3 py-3">{invoice?.customer || "-"}</td>
                    <td className="whitespace-nowrap px-3 py-3">{dates.join("، ") || "-"}</td>
                    <td className="whitespace-nowrap px-3 py-3">{invoice ? formatAmount(invoice.amount) : "-"}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {sony ? (
                        <div className="space-y-1 text-xs">
                          <div><span className="text-slate-500">رقم الفيزا:</span> <span className="font-mono font-semibold">{sony.card || "-"}</span></div>
                          <div><span className="text-slate-500">رقم التفويض:</span> <span className="font-semibold">{sony.authorization || "-"}</span></div>
                          <div><span className="text-slate-500">المبلغ:</span> <span className="font-semibold">{formatAmount(sony.amount)}</span></div>
                        </div>
                      ) : "-"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold">{authorization?.authorization || "-"}</td>
                    <td className="whitespace-nowrap px-3 py-3">{authorization ? formatAmount(authorization.amount) : "-"}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <button type="button" onClick={() => void approvePendingMatch(match.id)} className="ml-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white">اعتماد</button>
                      <button type="button" onClick={() => void rejectPendingMatch(match.id)} className="ml-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white">رفض</button>
                      <button type="button" onClick={() => startReplacingPendingMatch(match)} className="rounded-lg border border-amber-400 bg-white px-2.5 py-1.5 text-xs font-bold text-amber-800">استبدال</button>
                    </td>
                  </tr>
                )
              })}
              {!visiblePendingMatches.length && <tr><td colSpan={8} className="px-3 py-10 text-center text-slate-400">{data.pendingMatches.length ? "لا توجد مطابقات تطابق البحث والفلاتر المحددة." : "لا توجد مطابقات بحاجة إلى تأكيدك حالياً."}</td></tr>}
            </TableShell>
          </div>
        )}

        {tab === "confirmed" && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              المطابقات المكتملة فقط: مجموع السوني والتفويض يساوي مبلغ الفاتورة.
            </div>
            <MatchFiltersPanel
              search={confirmedSearch} onSearch={setConfirmedSearch}
              dateFrom={confirmedFilterDateFrom} onDateFrom={setConfirmedFilterDateFrom}
              dateTo={confirmedFilterDateTo} onDateTo={setConfirmedFilterDateTo}
              minAmount={confirmedMinAmount} onMinAmount={setConfirmedMinAmount}
              maxAmount={confirmedMaxAmount} onMaxAmount={setConfirmedMaxAmount}
              resultCount={visibleConfirmedLinks.length} totalCount={confirmedLinks.length}
              invalid={!!confirmedFiltersInvalid}
              onReset={() => { setConfirmedSearch(""); setConfirmedFilterDateFrom(""); setConfirmedFilterDateTo(""); setConfirmedMinAmount(""); setConfirmedMaxAmount("") }}
            />
            <LinkTable data={data} links={visibleConfirmedLinks} invoiceStatus={invoiceStatus} sonyById={sonyById} authorizationById={authorizationById} selectedLinkId="" onSelectForAuthorization={setSelectedLinkForAuthorizationId} onRemove={removeLink} emptyMessage={confirmedLinks.length ? "لا توجد مطابقات تطابق البحث والفلاتر المحددة." : "لا توجد مطابقات مؤكدة بالكامل بعد."} />
          </div>
        )}

        {invoiceDetails && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" dir="rtl">
            <div role="dialog" aria-modal="true" aria-labelledby="invoice-details-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
              <h2 id="invoice-details-title" className="text-lg font-bold text-slate-900">تفاصيل الفاتورة</h2>
              <div className="mt-4 space-y-3 rounded-xl bg-slate-50 p-4">
                <div><span className="text-sm text-slate-500">اسم الزبون</span><div className="mt-1 font-semibold text-slate-900">{invoiceDetails.customer || "-"}</div></div>
                <div><span className="text-sm text-slate-500">رقم الفاتورة</span><div className="mt-1 font-semibold text-slate-900">{invoiceDetails.number || "-"}</div></div>
                <div><span className="text-sm text-slate-500">تاريخ الفاتورة</span><div className="mt-1 font-semibold text-slate-900">{invoiceDetails.date || "-"}</div></div>
              </div>
              <div className="mt-4 flex justify-end">
                <button type="button" onClick={() => setInvoiceDetails(null)} className="rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-bold text-white">إغلاق</button>
              </div>
            </div>
          </div>
        )}

        {importChoiceOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" dir="rtl">
            <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
              <h2 className="text-lg font-bold text-slate-900">رفع ملف الفواتير</h2>
              <p className="mt-2 text-sm text-slate-600">هل تريد استبدال الفواتير الحالية ببيانات الملف الجديد، أو إضافتها إلى الفواتير الموجودة؟</p>
              <div className="mt-5 grid gap-3">
                <button type="button" onClick={() => void replaceImportedInvoices()} className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700 hover:bg-red-100">استبدال البيانات الحالية بالملف الجديد</button>
                <button type="button" onClick={() => void appendImportedInvoices()} className="rounded-xl bg-cyan-700 px-4 py-3 text-sm font-bold text-white hover:bg-cyan-800">الإضافة إلى الفواتير الموجودة</button>
                <button type="button" onClick={() => { setImportChoiceOpen(false); setPendingImportedInvoices([]) }} className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50">إلغاء</button>
              </div>
            </div>
          </div>
        )}

        {duplicateDecisionsOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" dir="rtl">
            <div className="max-h-[85vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl">
              <div className="border-b border-slate-200 p-5">
                <h2 className="text-lg font-bold text-slate-900">الفواتير المكررة</h2>
                <p className="mt-1 text-sm text-slate-600">اختر الفواتير التي تريد إبقاءها، أو استخدم الخيار الجماعي للحذف أو الإبقاء.</p>
              </div>
              <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
                <button type="button" onClick={keepAllDuplicateCandidates} className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700">إبقاء الكل</button>
                <button type="button" onClick={deleteAllDuplicateCandidates} className="rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-red-700">حذف الكل</button>
              </div>
              <div className="max-h-[55vh] overflow-auto p-3">
                {duplicateGroups.map((group, groupIndex) =>
                  <div key={groupIndex} className="mb-3 overflow-hidden rounded-xl border border-slate-200">
                    <TableShell headers={["إبقاء", "رقم الفاتورة", "اسم الزبون", "المبلغ", "التاريخ", "البطاقة"]}>
                      {group.map(invoice =>
                        <tr key={invoice.id}>
                          <td className="px-3 py-3"><input type="checkbox" checked={keptDuplicateIds.has(invoice.id)} onChange={() => toggleDuplicateCandidate(invoice.id)} className="h-4 w-4" /></td>
                          <td className="whitespace-nowrap px-3 py-3 font-semibold">{invoice.number}</td>
                          <td className="px-3 py-3">{invoice.customer || "-"}</td>
                          <td className="whitespace-nowrap px-3 py-3">{formatAmount(invoice.amount)}</td>
                          <td className="whitespace-nowrap px-3 py-3">{invoice.date}</td>
                          <td className="whitespace-nowrap px-3 py-3 font-mono">{invoice.card || "-"}</td>
                        </tr>
                      )}
                    </TableShell>
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 p-4">
                <button type="button" onClick={() => { setDuplicateDecisionsOpen(false); setDuplicateGroups([]); setPendingImportedInvoices([]) }} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600">إلغاء</button>
                <button type="button" onClick={() => void applyDuplicateDecisions()} className="rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-bold text-white">تطبيق القرار</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function TableShell({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{headers.map(header => <th key={header} className="whitespace-nowrap px-3 py-3">{header}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      </div>
    </div>
  )
}

function AmountSearchControls({
  search, onSearch, min, onMin, max, onMax, sort, onSort,
}: {
  search: string
  onSearch: (value: string) => void
  min: string
  onMin: (value: string) => void
  max: string
  onMax: (value: string) => void
  sort: AmountSort
  onSort: (value: AmountSort) => void
}) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:grid-cols-2">
      <label className="relative min-w-0">
        <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input className={`${INPUT_CLASS} min-w-0 pr-9`} placeholder="بحث" value={search} onChange={event => onSearch(event.target.value)} />
      </label>
      <input type="number" min="0" step="0.01" className={`${INPUT_CLASS} min-w-0`} placeholder="من مبلغ" value={min} onChange={event => onMin(event.target.value)} />
      <input type="number" min="0" step="0.01" className={`${INPUT_CLASS} min-w-0`} placeholder="إلى مبلغ" value={max} onChange={event => onMax(event.target.value)} />
      <select className={`${INPUT_CLASS} min-w-0`} value={sort} onChange={event => onSort(event.target.value as AmountSort)}>
        <option value="none">ترتيب المبلغ</option>
        <option value="asc">من الأصغر للأكبر</option>
        <option value="desc">من الأكبر للأصغر</option>
      </select>
    </div>
  )
}

function MatchFiltersPanel({
  search, onSearch, dateFrom, onDateFrom, dateTo, onDateTo,
  minAmount, onMinAmount, maxAmount, onMaxAmount, resultCount, totalCount, invalid, onReset,
}: {
  search: string
  onSearch: (value: string) => void
  dateFrom: string
  onDateFrom: (value: string) => void
  dateTo: string
  onDateTo: (value: string) => void
  minAmount: string
  onMinAmount: (value: string) => void
  maxAmount: string
  onMaxAmount: (value: string) => void
  resultCount: number
  totalCount: number
  invalid: boolean
  onReset: () => void
}) {
  return (
    <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(240px,1.5fr)_160px_160px_150px_150px_auto]">
        <label className="relative min-w-0">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            className={`${INPUT_CLASS} min-w-0 pr-9`}
            placeholder="بحث بالاسم أو التفويض أو التاريخ أو رقم الفيزا أو المبلغ"
            aria-label="بحث بالاسم أو رقم التفويض أو التاريخ أو رقم الفيزا أو المبلغ"
            value={search}
            onChange={event => onSearch(event.target.value)}
          />
        </label>
        <label className="text-xs text-slate-500">من تاريخ<input type="date" className={INPUT_CLASS} value={dateFrom} onChange={event => onDateFrom(event.target.value)} /></label>
        <label className="text-xs text-slate-500">إلى تاريخ<input type="date" className={INPUT_CLASS} value={dateTo} onChange={event => onDateTo(event.target.value)} /></label>
        <label className="text-xs text-slate-500">من مبلغ<input type="number" min="0" step="0.01" className={INPUT_CLASS} placeholder="بدون حد أدنى" value={minAmount} onChange={event => onMinAmount(event.target.value)} /></label>
        <label className="text-xs text-slate-500">إلى مبلغ<input type="number" min="0" step="0.01" className={INPUT_CLASS} placeholder="بدون حد أعلى" value={maxAmount} onChange={event => onMaxAmount(event.target.value)} /></label>
        <button type="button" onClick={onReset} className="self-end rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">مسح الفلاتر</button>
      </div>
      {invalid && <p role="alert" className="text-xs font-semibold text-rose-700">تحقق من نطاق التاريخ والمبلغ؛ يجب أن تكون قيمة البداية أقل من أو تساوي قيمة النهاية.</p>}
      <p className="text-xs text-slate-400">الفترة تطابق تاريخ الفاتورة أو سوني أو التفويض، ونطاق المبلغ يطابق أحد مبالغها.</p>
      <p className="text-xs text-slate-500">عرض {resultCount.toLocaleString("ar")} من {totalCount.toLocaleString("ar")} مطابقة</p>
    </div>
  )
}

function InvoiceTable({
  data, filteredInvoices, sonyById, authorizationById, invoiceStatus, invoiceConfirmedDate, search, setSearch, dateFrom, setDateFrom, dateTo, setDateTo, statusFilter, setStatusFilter, selectedDeleteInvoiceIds, onToggleDeleteSelection, onDelete,
}: {
  data: VisaData
  filteredInvoices: VisaInvoice[]
  sonyById: Map<string, SonySale>
  authorizationById: Map<string, Authorization>
  invoiceStatus: (invoice: VisaInvoice) => "confirmed" | "partial" | "pending"
  invoiceConfirmedDate: (invoice: VisaInvoice) => string
  search: string
  setSearch: (value: string) => void
  dateFrom: string
  setDateFrom: (value: string) => void
  dateTo: string
  setDateTo: (value: string) => void
  statusFilter: InvoiceStatusFilter
  setStatusFilter: (value: InvoiceStatusFilter) => void
  selectedDeleteInvoiceIds: Set<string>
  onToggleDeleteSelection: (id: string) => void
  onDelete: (id: string) => Promise<void>
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:grid-cols-2 xl:grid-cols-[minmax(220px,1fr)_160px_160px_170px]">
        <label className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 px-3">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input className="w-full min-w-0 py-3 text-sm outline-none" placeholder="بحث بالفاتورة أو الزبون أو البطاقة" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <label className="text-xs text-slate-500">من تاريخ الفاتورة<input type="date" className={INPUT_CLASS} value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></label>
        <label className="text-xs text-slate-500">إلى تاريخ الفاتورة<input type="date" className={INPUT_CLASS} value={dateTo} onChange={event => setDateTo(event.target.value)} /></label>
        <label className="text-xs text-slate-500">الحالة
          <select className={INPUT_CLASS} value={statusFilter} onChange={event => setStatusFilter(event.target.value as InvoiceStatusFilter)}>
            <option value="all">كل الحالات</option>
            <option value="confirmed">مؤكد كامل</option>
            <option value="partial">جزئي</option>
            <option value="pending">غير مؤكد</option>
          </select>
        </label>
      </div>
      <TableShell headers={["تحديد", "رقم الفاتورة", "التاريخ", "الزبون", "البطاقة", "المبلغ", "سوني", "تفويض", "الحالة", ""]}>
        {filteredInvoices.map(invoice => {
          const links = data.links.filter(link => linkContainsInvoice(link, invoice.id))
          const sonyAmount = links.reduce((sum, link) =>
            sum + (linkedInvoiceIds(link).length > 1 && linkedInvoiceIds(link)[0] !== invoice.id ? 0 : sonyById.get(link.sonyId)?.amount ?? 0), 0)
          const authorizationAmount = links.reduce((sum, link) =>
            sum + (linkedInvoiceIds(link).length > 1 && linkedInvoiceIds(link)[0] !== invoice.id ? 0 : link.authorizationId ? authorizationById.get(link.authorizationId)?.amount ?? 0 : 0), 0)
          const sharedMatch = links.some(link => linkedInvoiceIds(link).length > 1 && linkedInvoiceIds(link)[0] !== invoice.id)
          const status = invoiceStatus(invoice)
          const confirmedDate = invoiceConfirmedDate(invoice)
          return (
            <tr key={invoice.id}>
              <td className="px-3 py-3">
                <input
                  type="checkbox"
                  checked={selectedDeleteInvoiceIds.has(invoice.id)}
                  onChange={() => onToggleDeleteSelection(invoice.id)}
                  aria-label={`تحديد الفاتورة ${invoice.number} للحذف`}
                  className="h-4 w-4"
                />
              </td>
              <td className="whitespace-nowrap px-3 py-3 font-semibold">{invoice.number}</td>
              <td className="whitespace-nowrap px-3 py-3">{invoice.date}</td>
              <td className="px-3 py-3">{invoice.customer || "-"}</td>
              <td className="whitespace-nowrap px-3 py-3 font-mono">{invoice.card || "-"}</td>
              <td className="whitespace-nowrap px-3 py-3 font-semibold">{formatAmount(invoice.amount)}</td>
              <td className="whitespace-nowrap px-3 py-3">{sharedMatch ? "ضمن مجموعة" : formatAmount(sonyAmount)}</td>
              <td className="whitespace-nowrap px-3 py-3">{sharedMatch ? "ضمن مجموعة" : formatAmount(authorizationAmount)}</td>
              <td className="whitespace-nowrap px-3 py-3">
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${status === "confirmed" ? "bg-emerald-100 text-emerald-700" : status === "partial" ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
                  {status === "confirmed" ? `مؤكد كامل${confirmedDate ? ` — وصول ${confirmedDate}` : ""}` : status === "partial" ? "جزئي" : "غير مؤكد"}
                </span>
              </td>
              <td className="px-3 py-3"><button type="button" title="حذف" onClick={() => void onDelete(invoice.id)} className="rounded-lg p-2 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></td>
            </tr>
          )
        })}
        {!filteredInvoices.length && <tr><td colSpan={10} className="px-3 py-10 text-center text-slate-400">لا توجد فواتير</td></tr>}
      </TableShell>
    </div>
  )
}

function SonyTable({ rows, onDelete }: { rows: SonySale[]; onDelete: (id: string) => Promise<void> }) {
  return (
    <TableShell headers={["التاريخ", "الزبون", "البطاقة", "المبلغ", "رقم التفويض", ""]}>
      {rows.map(row =>
        <tr key={row.id}>
          <td className="whitespace-nowrap px-3 py-3">{row.date}</td>
          <td className="px-3 py-3">{row.customer || "-"}</td>
          <td className="whitespace-nowrap px-3 py-3 font-mono">{row.card || "-"}</td>
          <td className="whitespace-nowrap px-3 py-3 font-semibold">{formatAmount(row.amount)}</td>
          <td className="whitespace-nowrap px-3 py-3">{row.authorization || "-"}</td>
          <td className="px-3 py-3"><button type="button" title="حذف" onClick={() => void onDelete(row.id)} className="rounded-lg p-2 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></td>
        </tr>
      )}
      {!rows.length && <tr><td colSpan={6} className="px-3 py-10 text-center text-slate-400">لا توجد عمليات سوني</td></tr>}
    </TableShell>
  )
}

function AuthorizationTable({ rows, onDelete }: { rows: Authorization[]; onDelete: (id: string) => Promise<void> }) {
  return (
    <TableShell headers={["التاريخ", "رقم التفويض", "البطاقة", "المبلغ", "مرجع البنك", "نوع التفويض", ""]}>
      {rows.map(row =>
        <tr key={row.id}>
          <td className="whitespace-nowrap px-3 py-3">{row.date}</td>
          <td className="whitespace-nowrap px-3 py-3 font-semibold">{row.authorization || "-"}</td>
          <td className="whitespace-nowrap px-3 py-3 font-mono">{row.card || "-"}</td>
          <td className="whitespace-nowrap px-3 py-3 font-semibold">{formatAmount(row.amount)}</td>
          <td className="px-3 py-3">{row.bankReference || "-"}</td>
          <td className="whitespace-nowrap px-3 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${row.source === "merchant_commission" ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-700"}`}>{row.sourceLabel || "تفويض بنكي"}</span></td>
          <td className="px-3 py-3"><button type="button" title="حذف" onClick={() => void onDelete(row.id)} className="rounded-lg p-2 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></td>
        </tr>
      )}
      {!rows.length && <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400">لا توجد تفويضات</td></tr>}
    </TableShell>
  )
}

function LinkTable({
  data, links, invoiceStatus, sonyById, authorizationById, selectedLinkId, onSelectForAuthorization, onRemove, emptyMessage,
}: {
  data: VisaData
  links: VisaLink[]
  invoiceStatus: (invoice: VisaInvoice) => "confirmed" | "partial" | "pending"
  sonyById: Map<string, SonySale>
  authorizationById: Map<string, Authorization>
  selectedLinkId: string
  onSelectForAuthorization: (id: string) => void
  onRemove: (linkId: string) => Promise<void>
  emptyMessage: string
}) {
  const [page, setPage] = useState(1)
  const pageSize = 5
  const pageCount = Math.max(1, Math.ceil(links.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const visibleLinks = links.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  return (
    <div className="space-y-2">
      <TableShell headers={["الفاتورة", "تاريخ الفاتورة", "مجموع الفواتير", "سوني كاشير", "التفويض", "تاريخ وصول التفويض", "الحالة", "إجراء", ""]}>
        {visibleLinks.map(link => {
          const invoices = linkedInvoiceIds(link)
            .map(id => data.invoices.find(row => row.id === id))
            .filter((row): row is VisaInvoice => !!row)
          const invoice = invoices[0]
          const sony = sonyById.get(link.sonyId)
          const authorization = link.authorizationId ? authorizationById.get(link.authorizationId) : undefined
          const invoiceAmount = roundAmount(invoices.reduce((sum, row) => sum + row.amount, 0))
          const fullyMatched = invoices.length > 0 && invoices.every(row => invoiceStatus(row) === "confirmed")
          return (
            <tr key={link.id} className={selectedLinkId === link.id ? "bg-amber-50" : fullyMatched ? "bg-emerald-50/60" : "bg-amber-50/40"}>
              <td className="whitespace-nowrap px-3 py-3 font-semibold">{invoices.map(row => row.number).join(" + ") || "-"}</td>
              <td className="whitespace-nowrap px-3 py-3">{Array.from(new Set(invoices.map(row => row.date))).join("، ") || "-"}</td>
              <td className="whitespace-nowrap px-3 py-3 font-semibold">{formatAmount(invoiceAmount)}</td>
              <td className="whitespace-nowrap px-3 py-3">{sony ? `${formatAmount(sony.amount)} — ${sony.customer || sony.card || "-"}` : "-"}</td>
              <td className="whitespace-nowrap px-3 py-3">{authorization ? `${authorization.authorization || "-"} — ${formatAmount(authorization.amount)}` : "بانتظار التفويض"}</td>
              <td className="whitespace-nowrap px-3 py-3">{authorization?.date || "-"}</td>
              <td className="whitespace-nowrap px-3 py-3">
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${fullyMatched ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
                  {fullyMatched ? "مؤكد كامل" : "جزئي"}
                </span>
              </td>
              <td className="px-3 py-3">
                {!authorization && !fullyMatched && <button type="button" onClick={() => onSelectForAuthorization(selectedLinkId === link.id ? "" : link.id)} className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold ${selectedLinkId === link.id ? "bg-amber-200 text-amber-900" : "bg-cyan-100 text-cyan-800"}`}>
                  {selectedLinkId === link.id ? "محدد لإضافة تفويض" : "إضافة تفويض"}
                </button>}
              </td>
              <td className="px-3 py-3"><button type="button" title="إزالة الربط" onClick={() => void onRemove(link.id)} className="rounded-lg p-2 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button></td>
            </tr>
          )
        })}
        {!links.length && <tr><td colSpan={9} className="px-3 py-10 text-center text-slate-400">{emptyMessage}</td></tr>}
      </TableShell>
      {links.length > pageSize && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
          <span>الصفحة {currentPage} من {pageCount} — عرض 5 سجلات في الصفحة</span>
          <div className="flex gap-2">
            <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">السابق</button>
            <button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">التالي</button>
          </div>
        </div>
      )}
    </div>
  )
}
