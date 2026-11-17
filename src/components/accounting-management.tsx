"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { ArrowRight, BookOpenCheck, CircleAlert, Globe, Mail, MapPin, Pencil, Phone, Plus, Save, Search, Trash2, Users, WalletCards, X } from "lucide-react"
import {
  EMPTY_ACCOUNTING_DATA,
  cashboxStorageKey,
  loadAccountingDirectory,
  nextAvailableNumber,
  saveAccountingData,
  type AccountType,
  type AccountCurrency,
  type TradingAccountLine,
  type AccountDetails,
  type AccountSalesTier,
  type AccountStatus,
  type AccountingMovement,
  type AccountingData,
  type AccountingDirectory,
  type BalanceSide,
  type CashboxLedgerData,
  type CashboxLedgerEntry,
  type DirectoryCustomer,
  type JournalAccountLine,
  type LedgerAccount,
  type PartyAccount,
  type PartyKind,
  type SalesPriceTier,
} from "../lib/accounting"
import { centralStorageEnabled, centralStorageGet, centralStorageSet } from "../lib/central-storage"

type DirectorySection = "customers" | "suppliers" | "accounts"
type MovementType = "invoice" | "receipt" | "payment" | "journal"
type MovementFilter = "all" | MovementType
type JournalLineDraft = { id: string; account: string; debit: string; credit: string }
type SupplierFuelInvoice = {
  id: string
  invoiceNumber: string
  supplierId?: string
  supplier: string
  date: string
  product: string
  quantity: number
  unitPrice: number
}
type SupplierFuelData = { invoices?: SupplierFuelInvoice[]; [key: string]: unknown }

const INPUT_CLASS = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-cyan-700 focus:ring-2 focus:ring-cyan-100"
const ACCOUNT_TYPES: Array<{ value: AccountType; label: string; side: BalanceSide }> = [
  { value: "asset", label: "أصول", side: "debit" },
  { value: "liability", label: "التزامات", side: "credit" },
  { value: "equity", label: "حقوق ملكية", side: "credit" },
  { value: "income", label: "إيرادات", side: "credit" },
  { value: "expense", label: "مصروفات", side: "debit" },
]
const TRADING_LINES: Array<{ value: TradingAccountLine; label: string; side: BalanceSide; accountType: AccountType; profitSign: 1 | -1 }> = [
  { value: "sales", label: "مبيعات", side: "credit", accountType: "income", profitSign: 1 },
  { value: "purchases", label: "مشتريات", side: "debit", accountType: "expense", profitSign: -1 },
  { value: "allowed_discount", label: "خصم مسموح به", side: "debit", accountType: "expense", profitSign: -1 },
  { value: "earned_discount", label: "خصم مكتسب", side: "credit", accountType: "income", profitSign: 1 },
  { value: "sales_returns", label: "مردودات مبيعات", side: "debit", accountType: "expense", profitSign: -1 },
  { value: "purchase_returns", label: "مردودات مشتريات", side: "credit", accountType: "income", profitSign: 1 },
  { value: "sales_agent_commission", label: "عمولة وكلاء بيع", side: "debit", accountType: "expense", profitSign: -1 },
  { value: "purchase_agent_commission", label: "عمولة وكلاء مشتريات", side: "debit", accountType: "expense", profitSign: -1 },
]
const ACCOUNT_CURRENCIES: Array<{ value: AccountCurrency; label: string; symbol: string }> = [
  { value: "ILS", label: "شيكل إسرائيلي", symbol: "₪" },
  { value: "USD", label: "دولار أمريكي", symbol: "$" },
  { value: "EUR", label: "يورو", symbol: "€" },
  { value: "JOD", label: "دينار أردني", symbol: "د.أ" },
]
const SALES_TIERS: Array<{ value: AccountSalesTier; label: string }> = [
  { value: "price1", label: "سعر البيع الأول" },
  { value: "price2", label: "سعر البيع الثاني" },
  { value: "price3", label: "سعر البيع الثالث" },
  { value: "price4", label: "سعر البيع الرابع" },
  { value: "price5", label: "سعر البيع الخامس" },
  { value: "offer", label: "سعر العرض" },
]
const FALLBACK_SALES_TIERS: Array<{ value: SalesPriceTier; label: string }> = [
  { value: "price1", label: "سعر البيع الأول" },
  { value: "price2", label: "سعر البيع الثاني" },
  { value: "price3", label: "سعر البيع الثالث" },
  { value: "price4", label: "سعر البيع الرابع" },
  { value: "price5", label: "سعر البيع الخامس" },
]
const EMPTY_ACCOUNT_DETAILS: AccountDetails = {
  englishName: "",
  street: "",
  cityCountry: "",
  email: "",
  website: "",
  workPhone: "",
  fax: "",
  mobilePhone: "",
  homePhone: "",
  managerName: "",
  licensedOperatorNumber: "",
  withholdingTaxRate: 0,
  taxFileNumber: "",
  taxAuthorityOffice: "",
  vatSubject: false,
  vatRate: 0,
  salesPriceTier: "price1",
  fallbackSalesPriceTier: "price1",
  commercialDiscount: 0,
  currency: "ILS",
  exchangeRate: 1,
  creditLimit: 0,
  creditPeriodDays: 0,
  status: "active",
  parentAccountId: "",
  defaultCostCenter: "",
  tradingAccountLine: null,
}

const EMPTY_CASHBOX: CashboxLedgerData = { boxes: [], entries: [] }

function isNumberTaken(numbers: string[], requested: string) {
  return numbers.some(value => value.trim() === requested || Number(value) === Number(requested))
}

function createId() {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function formatAmount(value: number) {
  return new Intl.NumberFormat("ar-PS", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function formatCurrency(value: number, currency: AccountCurrency) {
  const symbol = ACCOUNT_CURRENCIES.find(item => item.value === currency)?.symbol ?? currency
  return `${formatAmount(value)} ${symbol}`
}

function accountDetails(account: LedgerAccount): AccountDetails {
  return { ...EMPTY_ACCOUNT_DETAILS, ...account.details }
}
function normalizeSupplierName(name: string) {
  return name.normalize("NFKC").trim().toLocaleLowerCase("ar")
}
function dateInPalestine() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Gaza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date())
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

function sectionKind(section: DirectorySection): PartyKind {
  return section === "customers" ? "customer" : section === "suppliers" ? "supplier" : "account"
}

function accountTypeLabel(type: AccountType) {
  return ACCOUNT_TYPES.find(item => item.value === type)?.label ?? type
}

function accountTypeStyle(type: AccountType) {
  switch (type) {
    case "asset": return "bg-sky-50 text-sky-800 ring-sky-200"
    case "liability": return "bg-rose-50 text-rose-800 ring-rose-200"
    case "equity": return "bg-violet-50 text-violet-800 ring-violet-200"
    case "income": return "bg-emerald-50 text-emerald-800 ring-emerald-200"
    case "expense": return "bg-amber-50 text-amber-800 ring-amber-200"
  }
}

function movementTypeLabel(type: MovementType) {
  return type === "invoice" ? "فاتورة" : type === "receipt" ? "سند قبض" : type === "payment" ? "سند صرف" : "سند قيد"
}

function journalAccountLabel(line: JournalAccountLine) {
  return line.accountKind === "cashbox"
    ? `صندوق ${line.accountNumber} · ${line.accountName}`
    : `${line.accountNumber} · ${line.accountName}`
}

function accountKey(line: JournalAccountLine) {
  return `${line.accountKind}:${line.accountId}`
}

function entryLines(entry: CashboxLedgerEntry, boxes: CashboxLedgerData["boxes"], directory: AccountingDirectory) {
  const box = boxes.find(item => item.id === entry.boxId)
  const party = entry.counterpartyKind === "customer"
    ? directory.customers.find(item => item.id === entry.counterpartyId)
    : entry.counterpartyKind === "supplier"
      ? directory.data.suppliers.find(item => item.id === entry.counterpartyId)
      : entry.counterpartyKind === "account"
        ? directory.data.accounts.find(item => item.id === entry.counterpartyId)
        : undefined
  const counterpartyName = party?.name ?? entry.person
  const amount = entry.debit || entry.credit
  return {
    id: entry.id,
    date: entry.date,
    reference: entry.id.slice(0, 8),
    description: entry.note || (entry.debit ? "قبض نقدي" : "صرف نقدي"),
    debitAccount: entry.debit ? `الصندوق ${box?.number ?? ""} · ${box?.name ?? ""}` : `${entry.counterpartyNumber ?? ""} · ${counterpartyName}`,
    creditAccount: entry.debit ? `${entry.counterpartyNumber ?? ""} · ${counterpartyName}` : `الصندوق ${box?.number ?? ""} · ${box?.name ?? ""}`,
    amount,
  }
}

export function AccountingManagement({ username, section, onOpenFuelInvoice }: {
  username: string
  section: DirectorySection
  onOpenFuelInvoice?: (invoiceId: string) => void
}) {
  const [directory, setDirectory] = useState<AccountingDirectory | null>(null)
  const [cashbox, setCashbox] = useState<CashboxLedgerData>(EMPTY_CASHBOX)
  const [fuelData, setFuelData] = useState<SupplierFuelData>({ invoices: [] })
  const [fuelInvoiceError, setFuelInvoiceError] = useState("")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [number, setNumber] = useState("")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [openingBalance, setOpeningBalance] = useState("")
  const [openingSide, setOpeningSide] = useState<BalanceSide>("debit")
  const [accountType, setAccountType] = useState<AccountType>("asset")
  const [accountTradingLine, setAccountTradingLine] = useState<TradingAccountLine | "">("")
  const [accountCurrency, setAccountCurrency] = useState<AccountCurrency>("ILS")
  const [accountExchangeRate, setAccountExchangeRate] = useState("1")
  const [duplicateSuggestion, setDuplicateSuggestion] = useState("")
  const [selectedAccountId, setSelectedAccountId] = useState("")
  const [accountDetailsTab, setAccountDetailsTab] = useState<"general" | "trading" | "financial" | "ledger">("general")
  const [accountNameDraft, setAccountNameDraft] = useState("")
  const [accountDetailsDraft, setAccountDetailsDraft] = useState<AccountDetails>(EMPTY_ACCOUNT_DETAILS)
  const [accountSearch, setAccountSearch] = useState("")
  const [accountTypeFilter, setAccountTypeFilter] = useState<AccountType | "all">("all")
  const [showAccountForm, setShowAccountForm] = useState(false)
  const [showTradingStatement, setShowTradingStatement] = useState(false)
  const [tradingDateFrom, setTradingDateFrom] = useState(`${new Date().getFullYear()}-01-01`)
  const [tradingDateTo, setTradingDateTo] = useState(dateInPalestine())
  const [mappingSelection, setMappingSelection] = useState<Record<string, string>>({})
  const [selectedPartyId, setSelectedPartyId] = useState("")
  const [editingSupplier, setEditingSupplier] = useState<PartyAccount | null>(null)
  const [supplierNameDraft, setSupplierNameDraft] = useState("")
  const [supplierPhoneDraft, setSupplierPhoneDraft] = useState("")
  const [supplierOpeningBalanceDraft, setSupplierOpeningBalanceDraft] = useState("")
  const [supplierOpeningSideDraft, setSupplierOpeningSideDraft] = useState<BalanceSide>("debit")
  const [movementFilter, setMovementFilter] = useState<MovementFilter>("all")
  const [editingMovement, setEditingMovement] = useState<AccountingMovement | null>(null)
  const [movementDateDraft, setMovementDateDraft] = useState("")
  const [movementReferenceDraft, setMovementReferenceDraft] = useState("")
  const [movementDescriptionDraft, setMovementDescriptionDraft] = useState("")
  const [movementAmountDraft, setMovementAmountDraft] = useState("")
  const [editingLegacyEntry, setEditingLegacyEntry] = useState<CashboxLedgerEntry | null>(null)
  const [legacyDateDraft, setLegacyDateDraft] = useState("")
  const [legacyNoteDraft, setLegacyNoteDraft] = useState("")
  const [legacyAmountDraft, setLegacyAmountDraft] = useState("")
  const [movementType, setMovementType] = useState<MovementType>("invoice")
  const [movementDate, setMovementDate] = useState(dateInPalestine)
  const [movementReference, setMovementReference] = useState("")
  const [movementDescription, setMovementDescription] = useState("")
  const [movementAmount, setMovementAmount] = useState("")
  const [counterAccount, setCounterAccount] = useState("")
  const [journalLines, setJournalLines] = useState<JournalLineDraft[]>([
    { id: createId(), account: "", debit: "", credit: "" },
    { id: createId(), account: "", debit: "", credit: "" },
  ])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError("")
    const storedCashbox = centralStorageEnabled
      ? centralStorageGet<CashboxLedgerData>(cashboxStorageKey(username))
      : Promise.resolve().then(() => {
        try {
          const raw = localStorage.getItem(cashboxStorageKey(username))
          return raw ? JSON.parse(raw) as CashboxLedgerData : null
        } catch (cause) {
          throw new Error("تعذرت قراءة سجل الصندوق المحلي.", { cause })
        }
      })
    void Promise.all([
      loadAccountingDirectory(username),
      storedCashbox,
    ]).then(([loadedDirectory, loadedCashbox]) => {
      if (!active) return
      if (loadedCashbox && (!Array.isArray(loadedCashbox.boxes) || !Array.isArray(loadedCashbox.entries))) {
        throw new Error("بيانات الصندوق المالي المحفوظة غير صالحة.")
      }
      setDirectory(loadedDirectory)
      setCashbox(loadedCashbox ?? EMPTY_CASHBOX)
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : "تعذر تحميل بيانات الحسابات.")
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [username])

  useEffect(() => {
    let active = true
    const storageKey = `fuel_inventory:${username.normalize("NFKC").trim().toLocaleLowerCase("en-US")}`
    const loadFuelInvoices = async () => {
      try {
        const stored = centralStorageEnabled
          ? await centralStorageGet<SupplierFuelData>(storageKey)
          : (() => {
            try {
              const raw = localStorage.getItem(storageKey)
              return raw ? JSON.parse(raw) as SupplierFuelData : null
            } catch (cause) {
              throw new Error("تعذرت قراءة بيانات فواتير المحروقات المحلية.", { cause })
            }
          })()
        if (stored?.invoices !== undefined && !Array.isArray(stored.invoices)) {
          throw new Error("قائمة فواتير المحروقات المحفوظة غير صالحة.")
        }
        const invoices = (stored?.invoices ?? []).filter((invoice): invoice is SupplierFuelInvoice =>
          Boolean(invoice)
          && typeof invoice === "object"
          && typeof (invoice as SupplierFuelInvoice).id === "string"
          && typeof (invoice as SupplierFuelInvoice).invoiceNumber === "string"
          && typeof (invoice as SupplierFuelInvoice).supplier === "string"
          && typeof (invoice as SupplierFuelInvoice).date === "string"
          && typeof (invoice as SupplierFuelInvoice).product === "string"
          && typeof (invoice as SupplierFuelInvoice).quantity === "number"
          && Number.isFinite((invoice as SupplierFuelInvoice).quantity)
          && typeof (invoice as SupplierFuelInvoice).unitPrice === "number"
          && Number.isFinite((invoice as SupplierFuelInvoice).unitPrice),
        )
        if (active) {
          setFuelData({ ...stored, invoices })
          setFuelInvoiceError("")
        }
      } catch (cause) {
        if (active) setFuelInvoiceError(cause instanceof Error ? cause.message : "تعذر تحميل فواتير المحروقات.")
      }
    }
    void loadFuelInvoices()
    return () => { active = false }
  }, [username])

  const currentKind = sectionKind(section)
  const fuelInvoices = fuelData.invoices ?? []
  const importedCustomerNumbers = useMemo(
    () => new Set((directory?.customers ?? []).filter(customer => customer.source === "existing").map(customer => customer.number)),
    [directory?.customers],
  )
  const currentRows = useMemo<Array<PartyAccount | DirectoryCustomer | LedgerAccount>>(() => {
    if (!directory) return []
    if (section === "customers") return directory.customers
    if (section === "suppliers") return directory.data.suppliers
    return directory.data.accounts
  }, [directory, section])
  const visibleRows = useMemo(() => {
    if (section !== "accounts") return currentRows
    const query = accountSearch.trim().toLocaleLowerCase("ar")
    return currentRows.filter(row => {
      if (!("type" in row)) return false
      const englishName = accountDetails(row).englishName
      return (accountTypeFilter === "all" || row.type === accountTypeFilter)
        && (!query || [row.number, row.name, englishName].some(value => value.toLocaleLowerCase("ar").includes(query)))
    }).sort((a, b) => Number(a.number) - Number(b.number))
  }, [accountSearch, accountTypeFilter, currentRows, section])
  const selectedAccount = section === "accounts"
    ? directory?.data.accounts.find(account => account.id === selectedAccountId)
    : undefined
  const transactionParties = section === "customers" ? directory?.customers ?? [] : section === "suppliers" ? directory?.data.suppliers ?? [] : []
  const selectedParty = transactionParties.find(party => party.id === selectedPartyId)
  const counterAccountOptions = useMemo(() => [
    ...(directory?.data.accounts ?? []).map(account => ({
      value: `account|${account.id}`,
      kind: "account" as const,
      id: account.id,
      number: account.number,
      name: account.name,
      label: `${account.number} · ${account.name} (${accountTypeLabel(account.type)})`,
    })),
    ...cashbox.boxes.map(box => ({
      value: `cashbox|${box.id}`,
      kind: "cashbox" as const,
      id: box.id,
      number: box.number,
      name: box.name,
      label: `صندوق ${box.number} · ${box.name}`,
    })),
  ], [cashbox.boxes, directory?.data.accounts])
  const journalAccountOptions = selectedParty
    ? [
      { value: `${currentKind}|${selectedParty.id}`, label: `${currentKind === "customer" ? "زبون" : "مورد"} ${selectedParty.number} · ${selectedParty.name}` },
      ...counterAccountOptions.map(item => ({ value: item.value, label: item.label })),
    ]
    : []
  const movementHistory = useMemo(
    () => directory?.data.movements.filter(movement => movement.partyKind === currentKind && movement.partyId === selectedPartyId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)) ?? [],
    [currentKind, directory?.data.movements, selectedPartyId],
  )
  const displayedMovementHistory = movementHistory.filter(movement => movementFilter === "all" || movement.type === movementFilter)
  const selectedSupplierFuelInvoices = section === "suppliers"
    ? fuelInvoices.filter(invoice => invoice.supplierId === selectedPartyId
      || (!invoice.supplierId && !!selectedParty && normalizeSupplierName(invoice.supplier) === normalizeSupplierName(selectedParty.name)))
      .sort((a, b) => b.date.localeCompare(a.date))
    : []
  const draftDebitTotal = journalLines.reduce((sum, line) => sum + (Number(line.debit) || 0), 0)
  const draftCreditTotal = journalLines.reduce((sum, line) => sum + (Number(line.credit) || 0), 0)
  const unmappedEntries = useMemo(
    () => cashbox.entries.filter(entry => !entry.movementId && (!entry.counterpartyKind || !entry.counterpartyId)),
    [cashbox.entries],
  )
  const postedEntries = useMemo(
    () => cashbox.entries.filter(entry => !entry.movementId && entry.counterpartyKind && entry.counterpartyId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [cashbox.entries],
  )
  const selectedSupplierLegacyEntries = section === "suppliers"
    ? postedEntries.filter(entry => entry.counterpartyKind === "supplier" && entry.counterpartyId === selectedPartyId)
    : []

  useEffect(() => {
    if (selectedPartyId && transactionParties.some(party => party.id === selectedPartyId)) return
    setSelectedPartyId(transactionParties[0]?.id ?? "")
  }, [selectedPartyId, transactionParties])

  const saveMaster = async (next: AccountingData) => {
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await saveAccountingData(username, next)
      const loaded = await loadAccountingDirectory(username)
      setDirectory(loaded)
      setDuplicateSuggestion("")
      return true
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حفظ دليل الحسابات: ${cause.message}` : "تعذر حفظ دليل الحسابات.")
      return false
    } finally {
      setBusy(false)
    }
  }

  const openSupplierEditor = (supplier: PartyAccount) => {
    setEditingSupplier(supplier)
    setSupplierNameDraft(supplier.name)
    setSupplierPhoneDraft(supplier.phone)
    setSupplierOpeningBalanceDraft(String(supplier.openingBalance))
    setSupplierOpeningSideDraft(supplier.openingSide)
    setError("")
    setNotice("")
  }

  const saveSupplierChanges = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!directory || !editingSupplier) return
    const cleanName = supplierNameDraft.trim()
    const openingBalance = Number(supplierOpeningBalanceDraft)
    if (!cleanName || !Number.isFinite(openingBalance) || openingBalance < 0) {
      setError("أدخل اسم المورد ورصيدًا افتتاحيًا صحيحًا (صفر أو أكثر).")
      return
    }
    const updatedSupplier = { ...editingSupplier, name: cleanName, phone: supplierPhoneDraft.trim(), openingBalance, openingSide: supplierOpeningSideDraft }
    const nextAccounting: AccountingData = {
      ...directory.data,
      suppliers: directory.data.suppliers.map(supplier => supplier.id === updatedSupplier.id ? updatedSupplier : supplier),
      movements: directory.data.movements.map(movement => ({
        ...movement,
        partyName: movement.partyKind === "supplier" && movement.partyId === updatedSupplier.id ? cleanName : movement.partyName,
        lines: movement.lines.map(line => line.accountKind === "supplier" && line.accountId === updatedSupplier.id
          ? { ...line, accountName: cleanName }
          : line),
      })),
    }
    const nextCashbox: CashboxLedgerData = {
      ...cashbox,
      entries: cashbox.entries.map(entry => entry.counterpartyKind === "supplier" && entry.counterpartyId === updatedSupplier.id
        ? { ...entry, person: cleanName }
        : entry),
    }
    const nextFuelData: SupplierFuelData = {
      ...fuelData,
      invoices: fuelInvoices.map(invoice => invoice.supplierId === updatedSupplier.id
        || (!invoice.supplierId && normalizeSupplierName(invoice.supplier) === normalizeSupplierName(editingSupplier.name))
        ? { ...invoice, supplierId: updatedSupplier.id, supplier: cleanName }
        : invoice),
    }
    setBusy(true)
    setError("")
    setNotice("")
    let masterSaved = false
    let cashboxSaved = false
    let fuelSaved = false
    try {
      await saveAccountingData(username, nextAccounting)
      masterSaved = true
      if (nextCashbox.entries.some((entry, index) => entry !== cashbox.entries[index])) {
        if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), nextCashbox)
        else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(nextCashbox))
        cashboxSaved = true
      }
      if (nextFuelData.invoices?.some((invoice, index) => invoice !== fuelInvoices[index])) {
        const fuelStorageKey = `fuel_inventory:${username.normalize("NFKC").trim().toLocaleLowerCase("en-US")}`
        if (centralStorageEnabled) await centralStorageSet(fuelStorageKey, nextFuelData)
        else localStorage.setItem(fuelStorageKey, JSON.stringify(nextFuelData))
        fuelSaved = true
      }
      setDirectory({ ...directory, data: nextAccounting })
      setCashbox(nextCashbox)
      setFuelData(nextFuelData)
      setEditingSupplier(null)
      setNotice("تم تحديث بيانات المورد، وظهرت التسمية الجديدة في حركاته.")
    } catch (cause) {
      let rollbackMessage = ""
      if (fuelSaved) {
        try {
          const fuelStorageKey = `fuel_inventory:${username.normalize("NFKC").trim().toLocaleLowerCase("en-US")}`
          if (centralStorageEnabled) await centralStorageSet(fuelStorageKey, fuelData)
          else localStorage.setItem(fuelStorageKey, JSON.stringify(fuelData))
        } catch (rollbackCause) {
          rollbackMessage += ` تعذر استعادة أسماء المورد في فواتير المحروقات: ${rollbackCause instanceof Error ? rollbackCause.message : "خطأ غير معروف"}.`
        }
      }
      if (cashboxSaved) {
        try {
          if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), cashbox)
          else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(cashbox))
        } catch (rollbackCause) {
          rollbackMessage += ` تعذر استعادة سندات الصندوق: ${rollbackCause instanceof Error ? rollbackCause.message : "خطأ غير معروف"}.`
        }
      }
      if (masterSaved) {
        try {
          await saveAccountingData(username, directory.data)
        } catch (rollbackCause) {
          rollbackMessage += ` تعذر التراجع عن تحديث دليل الموردين: ${rollbackCause instanceof Error ? rollbackCause.message : "خطأ غير معروف"}. راجع البيانات قبل المتابعة.`
        }
      }
      setError(`تعذر حفظ تعديل المورد: ${cause instanceof Error ? cause.message : "حدث خطأ في التخزين."}${rollbackMessage}`)
    } finally {
      setBusy(false)
    }
  }

  const deleteSupplier = async (supplier: PartyAccount) => {
    if (!directory || busy) return
    if (fuelInvoiceError) {
      setError("تعذر التأكد من وجود فواتير محروقات مرتبطة؛ لا يمكن حذف المورد قبل نجاح تحميل فواتير المحروقات.")
      return
    }
    const linkedMovements = directory.data.movements.filter(movement =>
      (movement.partyKind === "supplier" && movement.partyId === supplier.id)
      || movement.lines.some(line => line.accountKind === "supplier" && line.accountId === supplier.id),
    )
    const linkedFuelInvoices = fuelInvoices.filter(invoice => invoice.supplierId === supplier.id
      || (!invoice.supplierId && normalizeSupplierName(invoice.supplier) === normalizeSupplierName(supplier.name)))
    const linkedCashboxEntries = cashbox.entries.filter(entry => entry.counterpartyKind === "supplier" && entry.counterpartyId === supplier.id)
    if (linkedMovements.length || linkedFuelInvoices.length || linkedCashboxEntries.length) {
      setError(`لا يمكن حذف المورد «${supplier.name}» قبل معالجة سجلاته المرتبطة: ${linkedMovements.length} حركة مالية، و${linkedCashboxEntries.length} سند صندوق، و${linkedFuelInvoices.length} فاتورة محروقات. احذف السجلات من صفحاتها أولاً.`)
      return
    }
    if (!window.confirm(`حذف المورد «${supplier.name}» (${supplier.number}) من دليل الموردين؟`)) return
    const next: AccountingData = {
      ...directory.data,
      suppliers: directory.data.suppliers.filter(item => item.id !== supplier.id),
    }
    if (await saveMaster(next)) {
      if (selectedPartyId === supplier.id) setSelectedPartyId("")
      setNotice(`تم حذف المورد «${supplier.name}» من الدليل.`)
    }
  }

  const deleteAccount = async (account: LedgerAccount) => {
    if (!directory || busy) return
    const linkedMovements = directory.data.movements.filter(movement =>
      movement.lines.some(line => line.accountKind === "account" && line.accountId === account.id),
    )
    const childAccounts = directory.data.accounts.filter(item => item.details?.parentAccountId === account.id)
    const linkedCashboxEntries = cashbox.entries.filter(entry =>
      entry.counterpartyKind === "account" && entry.counterpartyId === account.id,
    )
    if (linkedMovements.length || childAccounts.length || linkedCashboxEntries.length) {
      setError(`لا يمكن حذف الحساب «${account.name}» لأنه مرتبط بـ ${linkedMovements.length} قيد، و${childAccounts.length} حساب فرعي، و${linkedCashboxEntries.length} سند صندوق. احذف القيود أو أعد ربطها، وانقل الحسابات الفرعية أولاً.`)
      return
    }
    if (!window.confirm(`حذف الحساب «${account.name}» رقم ${account.number}؟ لا يمكن التراجع عن هذا الإجراء.`)) return
    const next: AccountingData = {
      ...directory.data,
      accounts: directory.data.accounts.filter(item => item.id !== account.id),
    }
    if (await saveMaster(next)) {
      setSelectedAccountId("")
      setNotice(`تم حذف الحساب «${account.name}» من دليل الحسابات.`)
    }
  }

  const showPartyMovements = (party: PartyAccount) => {
    setSelectedPartyId(party.id)
    setMovementFilter("all")
    window.setTimeout(() => document.getElementById("party-movement-history")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0)
  }

  const openMovementEditor = (movement: AccountingMovement) => {
    setEditingMovement(movement)
    setMovementDateDraft(movement.date)
    setMovementReferenceDraft(movement.reference)
    setMovementDescriptionDraft(movement.description)
    setMovementAmountDraft(String(movement.amount))
    setError("")
    setNotice("")
  }

  const saveMovementChanges = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!directory || !editingMovement || busy) return
    const amount = Number(movementAmountDraft)
    if (!movementDateDraft || !movementReferenceDraft.trim() || !movementDescriptionDraft.trim()
      || (editingMovement.type !== "journal" && (!Number.isFinite(amount) || amount <= 0))) {
      setError("أدخل التاريخ والمرجع والبيان ومبلغًا صحيحًا أكبر من صفر.")
      return
    }
    const updatedMovement: AccountingMovement = {
      ...editingMovement,
      date: movementDateDraft,
      reference: movementReferenceDraft.trim(),
      description: movementDescriptionDraft.trim(),
      amount: editingMovement.type === "journal" ? editingMovement.amount : amount,
      lines: editingMovement.type === "journal"
        ? editingMovement.lines
        : editingMovement.lines.map(line => ({
          ...line,
          debit: line.debit > 0 ? amount : 0,
          credit: line.credit > 0 ? amount : 0,
        })),
    }
    const nextAccounting: AccountingData = {
      ...directory.data,
      movements: directory.data.movements.map(movement => movement.id === updatedMovement.id ? updatedMovement : movement),
    }
    const nextCashbox: CashboxLedgerData = {
      ...cashbox,
      entries: cashbox.entries.map(entry => {
        if (entry.movementId !== updatedMovement.id) return entry
        const line = updatedMovement.lines.find(item => item.accountKind === "cashbox" && item.accountId === entry.boxId)
        return line ? {
          ...entry,
          date: updatedMovement.date,
          note: updatedMovement.description,
          debit: line.debit,
          credit: line.credit,
        } : entry
      }),
    }
    setBusy(true)
    setError("")
    setNotice("")
    let masterSaved = false
    try {
      await saveAccountingData(username, nextAccounting)
      masterSaved = true
      if (nextCashbox.entries.some((entry, index) => entry !== cashbox.entries[index])) {
        if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), nextCashbox)
        else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(nextCashbox))
      }
      setDirectory({ ...directory, data: nextAccounting })
      setCashbox(nextCashbox)
      setEditingMovement(null)
      setNotice("تم تحديث الحركة المالية والقيد المرتبط بها.")
    } catch (cause) {
      let rollbackMessage = ""
      if (masterSaved) {
        try {
          await saveAccountingData(username, directory.data)
        } catch (rollbackCause) {
          rollbackMessage = ` تعذر التراجع عن القيد المعدّل: ${rollbackCause instanceof Error ? rollbackCause.message : "خطأ غير معروف"}. راجع دفتر الحسابات قبل المتابعة.`
        }
      }
      setError(`تعذر حفظ تعديل الحركة: ${cause instanceof Error ? cause.message : "حدث خطأ في التخزين."}${rollbackMessage}`)
    } finally {
      setBusy(false)
    }
  }

  const deleteMovement = async (movement: AccountingMovement) => {
    if (!directory || busy) return
    if (!window.confirm(`حذف ${movementTypeLabel(movement.type)} رقم «${movement.reference}» بقيمة ${formatAmount(movement.amount)}؟ سيتم حذف قيده وحركة الصندوق المرتبطة به إن وجدت.`)) return
    const nextAccounting: AccountingData = {
      ...directory.data,
      movements: directory.data.movements.filter(item => item.id !== movement.id),
    }
    const nextCashbox: CashboxLedgerData = {
      ...cashbox,
      entries: cashbox.entries.filter(entry => entry.movementId !== movement.id),
    }
    setBusy(true)
    setError("")
    setNotice("")
    let masterSaved = false
    try {
      await saveAccountingData(username, nextAccounting)
      masterSaved = true
      if (nextCashbox.entries.length !== cashbox.entries.length) {
        if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), nextCashbox)
        else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(nextCashbox))
      }
      setDirectory({ ...directory, data: nextAccounting })
      setCashbox(nextCashbox)
      setNotice("تم حذف الحركة وقيدها المرتبط، مع تحديث رصيد الطرف والصندوق.")
    } catch (cause) {
      let rollbackMessage = ""
      if (masterSaved) {
        try {
          await saveAccountingData(username, directory.data)
        } catch (rollbackCause) {
          rollbackMessage = ` تعذر استعادة القيد: ${rollbackCause instanceof Error ? rollbackCause.message : "خطأ غير معروف"}. راجع دفتر الحسابات قبل المتابعة.`
        }
      }
      setError(`تعذر حذف الحركة بالكامل: ${cause instanceof Error ? cause.message : "حدث خطأ في التخزين."}${rollbackMessage}`)
    } finally {
      setBusy(false)
    }
  }

  const openLegacyEntryEditor = (entry: CashboxLedgerEntry) => {
    setEditingLegacyEntry(entry)
    setLegacyDateDraft(entry.date)
    setLegacyNoteDraft(entry.note)
    setLegacyAmountDraft(String(entry.debit || entry.credit))
    setError("")
    setNotice("")
  }

  const saveLegacyEntryChanges = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingLegacyEntry || busy) return
    const amount = Number(legacyAmountDraft)
    if (!legacyDateDraft || !Number.isFinite(amount) || amount <= 0) {
      setError("أدخل تاريخًا ومبلغًا صحيحًا أكبر من صفر.")
      return
    }
    const nextCashbox: CashboxLedgerData = {
      ...cashbox,
      entries: cashbox.entries.map(entry => entry.id === editingLegacyEntry.id
        ? {
          ...entry,
          date: legacyDateDraft,
          note: legacyNoteDraft.trim(),
          debit: entry.debit > 0 ? amount : 0,
          credit: entry.credit > 0 ? amount : 0,
        }
        : entry),
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), nextCashbox)
      else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(nextCashbox))
      setCashbox(nextCashbox)
      setEditingLegacyEntry(null)
      setNotice("تم تعديل سند الصندوق القديم.")
    } catch (cause) {
      setError(`تعذر تعديل سند الصندوق: ${cause instanceof Error ? cause.message : "حدث خطأ في التخزين."}`)
    } finally {
      setBusy(false)
    }
  }

  const deleteLegacyEntry = async (entry: CashboxLedgerEntry) => {
    if (busy || !window.confirm(`حذف سند الصندوق «${entry.note || (entry.debit ? "قبض نقدي" : "صرف نقدي")}» بقيمة ${formatAmount(entry.debit || entry.credit)}؟`)) return
    const nextCashbox: CashboxLedgerData = {
      ...cashbox,
      entries: cashbox.entries.filter(item => item.id !== entry.id),
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), nextCashbox)
      else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(nextCashbox))
      setCashbox(nextCashbox)
      setNotice("تم حذف سند الصندوق وتحديث رصيد المورد والصندوق.")
    } catch (cause) {
      setError(`تعذر حذف سند الصندوق: ${cause instanceof Error ? cause.message : "حدث خطأ في التخزين."}`)
    } finally {
      setBusy(false)
    }
  }

  const openAccountDetails = (account: LedgerAccount) => {
    setSelectedAccountId(account.id)
    setAccountNameDraft(account.name)
    setAccountDetailsDraft(accountDetails(account))
    setAccountDetailsTab("general")
    setError("")
    setNotice("")
  }

  const updateAccountDetail = <K extends keyof AccountDetails>(field: K, value: AccountDetails[K]) => {
    setAccountDetailsDraft(current => ({ ...current, [field]: value }))
  }

  const saveAccountDetails = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!directory || !selectedAccount) return
    const cleanName = accountNameDraft.trim()
    const { withholdingTaxRate, vatRate, commercialDiscount, exchangeRate } = accountDetailsDraft
    if (!cleanName || !Number.isFinite(withholdingTaxRate) || withholdingTaxRate < 0 || withholdingTaxRate > 100
      || !Number.isFinite(vatRate) || vatRate < 0 || vatRate > 100
      || !Number.isFinite(commercialDiscount) || commercialDiscount < 0 || commercialDiscount > 100
      || !Number.isFinite(exchangeRate) || exchangeRate <= 0
      || (accountDetailsDraft.creditLimit !== undefined && (!Number.isFinite(accountDetailsDraft.creditLimit) || accountDetailsDraft.creditLimit < 0))
      || (accountDetailsDraft.creditPeriodDays !== undefined && (!Number.isInteger(accountDetailsDraft.creditPeriodDays) || accountDetailsDraft.creditPeriodDays < 0))) {
      setError("تحقق من اسم الحساب والنسب (من 0 إلى 100) وسعر الصرف والحد الائتماني والفترة.")
      return
    }
    let parentId = accountDetailsDraft.parentAccountId
    const visitedParents = new Set<string>()
    while (parentId) {
      if (parentId === selectedAccount.id || visitedParents.has(parentId)) {
        setError("اختيار الحساب الأب سيؤدي إلى تكوين دائرة في شجرة الحسابات.")
        return
      }
      visitedParents.add(parentId)
      parentId = directory.data.accounts.find(account => account.id === parentId)?.details?.parentAccountId ?? ""
    }
    const next: AccountingData = {
      ...directory.data,
      accounts: directory.data.accounts.map(account => account.id === selectedAccount.id
        ? { ...account, name: cleanName, details: accountDetailsDraft }
        : account),
    }
    if (await saveMaster(next)) {
      setAccountNameDraft(cleanName)
      setNotice("تم حفظ بيانات الحساب.")
    }
  }

  const addRecord = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!directory) return
    const cleanNumber = number.trim()
    const cleanName = name.trim()
    const amount = Number(openingBalance || 0)
    if (!/^\d+$/.test(cleanNumber) || Number(cleanNumber) < 1 || !cleanName || !Number.isFinite(amount) || amount < 0) {
      setError("أدخل رقمًا صحيحًا يبدأ من 1، واسمًا، ورصيدًا افتتاحيًا صحيحًا (صفر أو أكثر).")
      return
    }

    const currentNumbers = section === "customers"
      ? directory.customers.map(item => item.number)
      : section === "suppliers"
        ? directory.data.suppliers.map(item => item.number)
        : directory.data.accounts.map(item => item.number)
    if (isNumberTaken(currentNumbers, cleanNumber)) {
      const available = nextAvailableNumber(currentNumbers, cleanNumber)
      setDuplicateSuggestion(available ?? "")
      setError(available
        ? `الرقم ${cleanNumber} مستخدم في قسم ${section === "customers" ? "الزبائن" : section === "suppliers" ? "الموردين" : "الحسابات"}. أقرب رقم متاح هو ${available}.`
        : "الرقم غير صالح أو لا يوجد رقم متاح بعده.")
      return
    }
    const exchangeRate = Number(accountExchangeRate)
    if (section === "accounts" && (!Number.isFinite(exchangeRate) || exchangeRate <= 0)) {
      setError("أدخل سعر صرف أكبر من صفر.")
      return
    }
    if (duplicateSuggestion && cleanNumber !== duplicateSuggestion) setDuplicateSuggestion("")
    const record: PartyAccount = {
      id: createId(),
      number: cleanNumber,
      name: cleanName,
      phone: phone.trim(),
      openingBalance: amount,
      openingSide,
      createdAt: new Date().toISOString(),
    }
    const next: AccountingData = {
      ...directory.data,
      customers: section === "customers" ? [...directory.data.customers, record] : directory.data.customers,
      suppliers: section === "suppliers" ? [...directory.data.suppliers, record] : directory.data.suppliers,
      accounts: section === "accounts"
        ? [...directory.data.accounts, {
          ...record,
          type: accountType,
          details: { ...EMPTY_ACCOUNT_DETAILS, currency: accountCurrency, exchangeRate, tradingAccountLine: accountTradingLine || null },
        }]
        : directory.data.accounts,
    }
    if (await saveMaster(next)) {
      setNumber("")
      setName("")
      setPhone("")
      setOpeningBalance("")
      setAccountTradingLine("")
      setAccountCurrency("ILS")
      setAccountExchangeRate("1")
      setNotice(section === "customers" ? "تمت إضافة الزبون إلى دليل الحسابات." : section === "suppliers" ? "تمت إضافة المورد إلى دليل الحسابات." : "تمت إضافة الحساب إلى الدليل المحاسبي.")
    }
  }

  const saveLegacyMapping = async (entry: CashboxLedgerEntry) => {
    if (!directory) return
    const selected = mappingSelection[entry.id]
    const [kind, ...idParts] = selected?.split("|") ?? []
    const id = idParts.join("|")
    if ((kind !== "customer" && kind !== "supplier" && kind !== "account") || !id) {
      setError("اختر حسابًا صحيحًا لربط حركة الصندوق القديمة.")
      return
    }
    const partyKind: PartyKind = kind
    const target = kind === "customer"
      ? directory.customers.find(item => item.id === id)
      : kind === "supplier"
        ? directory.data.suppliers.find(item => item.id === id)
        : directory.data.accounts.find(item => item.id === id)
    if (!target) {
      setError("الحساب المختار لم يعد موجودًا. حدّث الصفحة ثم حاول مجددًا.")
      return
    }
    const nextCashbox = {
      ...cashbox,
      entries: cashbox.entries.map(item => item.id === entry.id
        ? { ...item, counterpartyKind: partyKind, counterpartyId: id, counterpartyNumber: target.number }
        : item),
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), nextCashbox)
      else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(nextCashbox))
      setCashbox(nextCashbox)
      setNotice("تم ربط الحركة القديمة بالحساب.")
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حفظ ربط الحركة القديمة: ${cause.message}` : "تعذر حفظ ربط الحركة القديمة.")
    } finally {
      setBusy(false)
    }
  }

  const resolveJournalAccount = (value: string): JournalAccountLine | null => {
    if (!directory || !selectedParty) return null
    const [kind, ...idParts] = value.split("|")
    const id = idParts.join("|")
    if (!id) return null
    if (kind === "customer" && currentKind === "customer" && selectedParty.id === id) {
      return { accountKind: "customer", accountId: id, accountNumber: selectedParty.number, accountName: selectedParty.name, debit: 0, credit: 0 }
    }
    if (kind === "supplier" && currentKind === "supplier" && selectedParty.id === id) {
      return { accountKind: "supplier", accountId: id, accountNumber: selectedParty.number, accountName: selectedParty.name, debit: 0, credit: 0 }
    }
    if (kind === "account") {
      const account = directory.data.accounts.find(item => item.id === id)
      return account ? { accountKind: "account", accountId: id, accountNumber: account.number, accountName: account.name, debit: 0, credit: 0 } : null
    }
    if (kind === "cashbox") {
      const box = cashbox.boxes.find(item => item.id === id)
      return box ? { accountKind: "cashbox", accountId: id, accountNumber: box.number, accountName: box.name, debit: 0, credit: 0 } : null
    }
    return null
  }

  const addMovement = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!directory || !selectedParty || (currentKind !== "customer" && currentKind !== "supplier")) {
      setError("اختر زبونًا أو موردًا قبل تسجيل الحركة.")
      return
    }
    const lines: JournalAccountLine[] = []
    let amount = 0
    if (movementType === "journal") {
      if (journalLines.length < 2) {
        setError("سند القيد يحتاج سطرين على الأقل.")
        return
      }
      for (const draft of journalLines) {
        const account = resolveJournalAccount(draft.account)
        const debit = Number(draft.debit || 0)
        const credit = Number(draft.credit || 0)
        if (!account || !Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0
          || (debit > 0) === (credit > 0)) {
          setError("كل سطر قيد يجب أن يختار حسابًا ويحتوي مبلغًا في المدين أو الدائن فقط.")
          return
        }
        account.debit = debit
        account.credit = credit
        lines.push(account)
      }
      if (new Set(lines.map(accountKey)).size !== lines.length) {
        setError("لا تكرر الحساب نفسه في أكثر من سطر داخل سند القيد.")
        return
      }
      if (!lines.some(line => line.accountKind === currentKind && line.accountId === selectedParty.id)) {
        setError("يجب أن يتضمن سند القيد حساب الزبون أو المورد المحدد.")
        return
      }
      const debitTotal = lines.reduce((sum, line) => sum + line.debit, 0)
      const creditTotal = lines.reduce((sum, line) => sum + line.credit, 0)
      if (debitTotal <= 0 || Math.abs(debitTotal - creditTotal) >= 0.005) {
        setError(`القيد غير متوازن: المدين ${formatAmount(debitTotal)} والدائن ${formatAmount(creditTotal)}.`)
        return
      }
      amount = debitTotal
    } else {
      const parsedAmount = Number(movementAmount)
      const contra = resolveJournalAccount(counterAccount)
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !contra) {
        setError("أدخل مبلغًا صحيحًا واختر الحساب المقابل.")
        return
      }
      const partyLine: JournalAccountLine = {
        accountKind: currentKind,
        accountId: selectedParty.id,
        accountNumber: selectedParty.number,
        accountName: selectedParty.name,
        debit: 0,
        credit: 0,
      }
      const partyIsDebit = movementType === "invoice"
        ? currentKind === "customer"
        : movementType === "payment"
      partyLine.debit = partyIsDebit ? parsedAmount : 0
      partyLine.credit = partyIsDebit ? 0 : parsedAmount
      contra.debit = partyIsDebit ? 0 : parsedAmount
      contra.credit = partyIsDebit ? parsedAmount : 0
      lines.push(partyLine, contra)
      amount = parsedAmount
    }

    if (!movementDate) {
      setError("أدخل تاريخ الحركة.")
      return
    }
    const id = createId()
    const description = movementDescription.trim() || movementTypeLabel(movementType)
    const movement: AccountingMovement = {
      id,
      date: movementDate,
      type: movementType,
      reference: movementReference.trim() || id.slice(0, 8),
      description,
      partyKind: currentKind,
      partyId: selectedParty.id,
      partyNumber: selectedParty.number,
      partyName: selectedParty.name,
      amount,
      lines,
      createdAt: new Date().toISOString(),
    }
    const nextAccounting: AccountingData = {
      ...directory.data,
      movements: [...directory.data.movements, movement],
    }
    const cashboxLines = lines.filter(line => line.accountKind === "cashbox")
    const nextCashbox: CashboxLedgerData = {
      ...cashbox,
      entries: [
        ...cashboxLines.map(line => ({
          id: createId(),
          movementId: id,
          boxId: line.accountId,
          date: movementDate,
          person: selectedParty.name,
          debit: line.debit,
          credit: line.credit,
          note: description,
          createdAt: movement.createdAt,
          counterpartyKind: currentKind,
          counterpartyId: selectedParty.id,
          counterpartyNumber: selectedParty.number,
        })),
        ...cashbox.entries,
      ],
    }
    setBusy(true)
    setError("")
    setNotice("")
    let masterSaved = false
    try {
      await saveAccountingData(username, nextAccounting)
      masterSaved = true
      if (cashboxLines.length) {
        if (centralStorageEnabled) await centralStorageSet(cashboxStorageKey(username), nextCashbox)
        else localStorage.setItem(cashboxStorageKey(username), JSON.stringify(nextCashbox))
      }
      setDirectory(await loadAccountingDirectory(username))
      if (cashboxLines.length) setCashbox(nextCashbox)
      setMovementReference("")
      setMovementDescription("")
      setMovementAmount("")
      setCounterAccount("")
      setJournalLines([
        { id: createId(), account: "", debit: "", credit: "" },
        { id: createId(), account: "", debit: "", credit: "" },
      ])
      setNotice(`تم تسجيل ${movementTypeLabel(movementType)} متوازن لل${currentKind === "customer" ? "زبون" : "مورد"} ${selectedParty.name}.`)
    } catch (cause) {
      let rollbackMessage = ""
      if (masterSaved) {
        try {
          await saveAccountingData(username, directory.data)
        } catch (rollbackCause) {
          rollbackMessage = ` تعذر التراجع عن القيد الأول: ${rollbackCause instanceof Error ? rollbackCause.message : "خطأ غير معروف"}. راجع دفتر الحسابات قبل إعادة المحاولة.`
        }
      }
      setError(`تعذر حفظ الحركة كاملة: ${cause instanceof Error ? cause.message : "حدث خطأ في التخزين."}${rollbackMessage}`)
    } finally {
      setBusy(false)
    }
  }

  const accountBalances = useMemo(() => {
    if (!directory) return new Map<string, { debit: number; credit: number }>()
    const balances = new Map<string, { debit: number; credit: number }>()
    const add = (kind: PartyKind, id: string, side: BalanceSide, amount: number) => {
      const key = `${kind}:${id}`
      const value = balances.get(key) ?? { debit: 0, credit: 0 }
      value[side] += amount
      balances.set(key, value)
    }
    for (const customer of directory.customers) add("customer", customer.id, customer.openingSide, customer.openingBalance)
    for (const supplier of directory.data.suppliers) add("supplier", supplier.id, supplier.openingSide, supplier.openingBalance)
    for (const account of directory.data.accounts) add("account", account.id, account.openingSide, account.openingBalance)
    for (const movement of directory.data.movements) {
      for (const line of movement.lines) {
        if (line.accountKind === "cashbox") continue
        if (line.debit > 0) add(line.accountKind, line.accountId, "debit", line.debit)
        if (line.credit > 0) add(line.accountKind, line.accountId, "credit", line.credit)
      }
    }
    for (const entry of postedEntries) {
      const kind = entry.counterpartyKind!
      const id = entry.counterpartyId!
      if (entry.debit > 0) add(kind, id, "credit", entry.debit)
      if (entry.credit > 0) add(kind, id, "debit", entry.credit)
    }
    return balances
  }, [directory, postedEntries])
  const accountSummary = useMemo(() => {
    if (!directory) return { count: 0, debitBalance: 0, currencyCount: 0, typeCount: 0 }
    const accounts = directory.data.accounts
    const debitBalance = accounts.reduce((sum, account) => {
      const balance = accountBalances.get(`account:${account.id}`) ?? {
        debit: account.openingSide === "debit" ? account.openingBalance : 0,
        credit: account.openingSide === "credit" ? account.openingBalance : 0,
      }
      return sum + Math.max(balance.debit - balance.credit, 0)
    }, 0)
    return {
      count: accounts.length,
      debitBalance,
      currencyCount: new Set(accounts.map(account => accountDetails(account).currency)).size,
      typeCount: new Set(accounts.map(account => account.type)).size,
    }
  }, [accountBalances, directory])

  const tradingStatementRows = useMemo(() => {
    const balances = new Map<string, { debit: number; credit: number }>()
    const add = (accountId: string, side: BalanceSide, amount: number) => {
      const balance = balances.get(accountId) ?? { debit: 0, credit: 0 }
      balance[side] += amount
      balances.set(accountId, balance)
    }
    const inPeriod = (date: string) => (!tradingDateFrom || date >= tradingDateFrom) && (!tradingDateTo || date <= tradingDateTo)
    for (const movement of directory?.data.movements ?? []) {
      if (!inPeriod(movement.date)) continue
      for (const line of movement.lines) {
        if (line.accountKind !== "account") continue
        if (line.debit > 0) add(line.accountId, "debit", line.debit)
        if (line.credit > 0) add(line.accountId, "credit", line.credit)
      }
    }
    for (const entry of postedEntries) {
      if (entry.counterpartyKind !== "account" || !entry.counterpartyId || !inPeriod(entry.date)) continue
      if (entry.debit > 0) add(entry.counterpartyId, "credit", entry.debit)
      if (entry.credit > 0) add(entry.counterpartyId, "debit", entry.credit)
    }
    return TRADING_LINES.map(line => {
      const accounts = (directory?.data.accounts ?? [])
        .filter(account => accountDetails(account).tradingAccountLine === line.value)
        .map(account => {
          const balance = balances.get(account.id) ?? { debit: 0, credit: 0 }
          return { account, ...balance }
        })
      const debit = accounts.reduce((sum, item) => sum + item.debit, 0)
      const credit = accounts.reduce((sum, item) => sum + item.credit, 0)
      const normalBalance = line.side === "debit" ? debit - credit : credit - debit
      return { ...line, accounts, debit, credit, normalBalance, contribution: normalBalance * line.profitSign }
    })
  }, [directory, postedEntries, tradingDateFrom, tradingDateTo])
  const tradingGrossResult = tradingStatementRows.reduce((sum, row) => sum + row.contribution, 0)
  const tradingPeriodValid = !tradingDateFrom || !tradingDateTo || tradingDateFrom <= tradingDateTo

  const journalRows = useMemo(
    () => {
      if (!directory) return []
      const movementRows = directory.data.movements.flatMap(movement => movement.lines.map((line, index) => {
        const label = journalAccountLabel(line)
        return {
          id: `${movement.id}:${index}`,
          date: movement.date,
          reference: movement.reference,
          description: movement.description,
          debitAccount: line.debit ? label : "—",
          creditAccount: line.credit ? label : "—",
          amount: line.debit || line.credit,
        }
      }))
      const rows = [...movementRows, ...postedEntries.map(entry => entryLines(entry, cashbox.boxes, directory))]
      const addOpeningRow = (id: string, number: string, name: string, side: BalanceSide, amount: number) => {
        if (!(amount > 0)) return
        const account = `${number} · ${name}`
        rows.unshift({
          id: `opening:${id}`,
          date: "افتتاحي",
          reference: `OPEN-${number}`,
          description: "رصيد افتتاحي",
          debitAccount: side === "debit" ? account : "الأرصدة الافتتاحية",
          creditAccount: side === "credit" ? account : "الأرصدة الافتتاحية",
          amount,
        })
      }
      for (const customer of directory.customers) {
        addOpeningRow(`customer:${customer.id}`, customer.number, `زبون · ${customer.name}`, customer.openingSide, customer.openingBalance)
      }
      for (const supplier of directory.data.suppliers) {
        addOpeningRow(`supplier:${supplier.id}`, supplier.number, `مورد · ${supplier.name}`, supplier.openingSide, supplier.openingBalance)
      }
      for (const account of directory.data.accounts) {
        addOpeningRow(`account:${account.id}`, account.number, account.name, account.openingSide, account.openingBalance)
      }
      for (const box of cashbox.boxes) {
        const openingBalance = box.openingBalance + (box.balanceAdjustment ?? 0)
        if (openingBalance > 0) addOpeningRow(`cashbox:${box.id}`, box.number, `صندوق · ${box.name}`, "debit", openingBalance)
        else if (openingBalance < 0) addOpeningRow(`cashbox:${box.id}`, box.number, `صندوق · ${box.name}`, "credit", Math.abs(openingBalance))
      }
      return rows
    },
    [cashbox.boxes, directory, postedEntries],
  )

  const pageTitle = section === "customers" ? "دليل الزبائن" : section === "suppliers" ? "دليل الموردين" : "دليل الحسابات"
  const headingIcon = section === "accounts" ? BookOpenCheck : section === "suppliers" ? WalletCards : Users

  if (loading) return <main dir="rtl" className="min-h-full p-8 text-center text-sm text-slate-600">جارٍ تحميل دليل الحسابات...</main>
  if (!directory) return <main dir="rtl" className="min-h-full p-8"><div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error || "تعذر تحميل دليل الحسابات."}</div></main>

  const Icon = headingIcon
  if (selectedAccount) {
    const details = accountDetailsDraft
    const currency = details.currency
    const balance = accountBalances.get(`account:${selectedAccount.id}`) ?? {
      debit: selectedAccount.openingSide === "debit" ? selectedAccount.openingBalance : 0,
      credit: selectedAccount.openingSide === "credit" ? selectedAccount.openingBalance : 0,
    }
    const localBalance = balance.debit - balance.credit
    const accountCurrencyBalance = currency === "ILS" ? localBalance : localBalance / details.exchangeRate
    const accountLedger = [
      ...(selectedAccount.openingBalance > 0 ? [{
        id: `opening:${selectedAccount.id}`,
        date: selectedAccount.createdAt.slice(0, 10) || "—",
        reference: "رصيد افتتاحي",
        description: "الرصيد الافتتاحي",
        debit: selectedAccount.openingSide === "debit" ? selectedAccount.openingBalance : 0,
        credit: selectedAccount.openingSide === "credit" ? selectedAccount.openingBalance : 0,
      }] : []),
      ...directory.data.movements.flatMap(movement => movement.lines
        .filter(line => line.accountKind === "account" && line.accountId === selectedAccount.id)
        .map((line, index) => ({
          id: `${movement.id}:${index}`,
          date: movement.date,
          reference: movement.reference,
          description: movement.description,
          debit: line.debit,
          credit: line.credit,
        }))),
      ...postedEntries.filter(entry => entry.counterpartyKind === "account" && entry.counterpartyId === selectedAccount.id)
        .map(entry => ({
          id: entry.id,
          date: entry.date,
          reference: entry.id.slice(0, 8),
          description: entry.note || (entry.debit ? "قبض نقدي" : "صرف نقدي"),
          debit: entry.credit,
          credit: entry.debit,
        })),
    ].sort((a, b) => a.date.localeCompare(b.date))
      .map((row, index, rows) => ({
        ...row,
        runningBalance: rows.slice(0, index + 1).reduce((sum, item) => sum + item.debit - item.credit, 0),
      }))
      .reverse()
    const textField = (label: string, field: keyof AccountDetails, options: { type?: string; dir?: "ltr" | "rtl"; icon?: typeof Mail } = {}) => {
      const FieldIcon = options.icon
      return (
        <label key={field} className="block text-xs font-semibold text-slate-700">
          {label}
          <span className="relative mt-1.5 block">
            {FieldIcon && <FieldIcon className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-400" />}
            <input type={options.type ?? "text"} value={details[field] as string}
              onChange={event => updateAccountDetail(field, event.target.value)}
              className={`${INPUT_CLASS} ${FieldIcon ? "pr-9" : ""}`} dir={options.dir} />
          </span>
        </label>
      )
    }
    const percentageField = (label: string, field: "withholdingTaxRate" | "vatRate" | "commercialDiscount", disabled = false) => (
      <label key={field} className="block text-xs font-semibold text-slate-700">
        {label} (%)
        <input type="number" min="0" max="100" step="0.01" value={details[field]} disabled={disabled}
          onChange={event => updateAccountDetail(field, Number(event.target.value))}
          className={`${INPUT_CLASS} mt-1.5 disabled:bg-slate-100 disabled:text-slate-400`} dir="ltr" />
      </label>
    )
    return (
      <main dir="rtl" className="min-h-full bg-slate-50 p-4 text-slate-900 sm:p-7">
        <div className="mx-auto max-w-6xl space-y-5">
          <header className="sticky top-0 z-20 rounded-2xl bg-slate-900 p-4 text-white shadow-lg sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <button type="button" onClick={() => { setSelectedAccountId(""); setError(""); setNotice("") }} aria-label="العودة إلى دليل الحسابات"
                  className="rounded-xl bg-white/10 p-2 text-white hover:bg-white/20"><ArrowRight className="h-5 w-5" /></button>
                <div className="min-w-0">
                  <p className="text-xs text-cyan-200">رقم الحساب {selectedAccount.number}</p>
                  <h1 className="truncate text-lg font-extrabold sm:text-xl">{accountNameDraft || selectedAccount.name}</h1>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className={`hidden rounded-full px-3 py-1.5 text-xs font-semibold sm:inline ${details.status === "suspended" ? "bg-rose-400/15 text-rose-100" : details.status === "collection" ? "bg-amber-400/15 text-amber-100" : "bg-emerald-400/15 text-emerald-100"}`}>
                  {details.status === "suspended" ? "موقوف" : details.status === "collection" ? "تحصيل" : "نشط"}
                </span>
                <span className="hidden rounded-full bg-white/10 px-3 py-1.5 text-xs sm:inline">{accountTypeLabel(selectedAccount.type)}</span>
                <button type="submit" form="account-details-form" disabled={busy}
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-50">
                  <Save className="h-4 w-4" />{busy ? "جارٍ الحفظ..." : "حفظ البيانات"}
                </button>
                <button type="button" onClick={() => void deleteAccount(selectedAccount)} disabled={busy}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-500/10 px-4 py-2.5 text-sm font-bold text-rose-100 hover:bg-rose-500/20 disabled:opacity-50">
                  <Trash2 className="h-4 w-4" />حذف الحساب
                </button>
              </div>
            </div>
          </header>
          {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}
          {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
          <section className="grid gap-3 sm:grid-cols-3">
            <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs text-slate-500">رصيد الحساب بعملته</p>
              <p className="mt-2 font-mono text-xl font-bold text-slate-900" dir="ltr">{formatCurrency(accountCurrencyBalance, currency)}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs text-slate-500">الرصيد بالعملة المحلية</p>
              <p className="mt-2 font-mono text-xl font-bold text-slate-900" dir="ltr">{formatCurrency(localBalance, "ILS")}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs text-slate-500">عملة الحساب · نوع الحساب</p>
              <p className="mt-2 text-sm font-bold text-slate-900">{ACCOUNT_CURRENCIES.find(item => item.value === currency)?.label} · {accountTypeLabel(selectedAccount.type)}</p>
            </article>
          </section>
          <nav className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm" aria-label="أقسام بيانات الحساب">
            {([
              ["general", "بيانات عامة"],
              ["trading", "بيانات المتاجرة"],
              ["financial", "بيانات أخرى"],
              ["ledger", "كشف الحركات"],
            ] as const).map(([tab, label]) => (
              <button key={tab} type="button" onClick={() => setAccountDetailsTab(tab)} aria-current={accountDetailsTab === tab ? "page" : undefined}
                className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold transition ${accountDetailsTab === tab ? "bg-cyan-800 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}>{label}</button>
            ))}
          </nav>
          <form id="account-details-form" onSubmit={event => void saveAccountDetails(event)} className="space-y-5" key={accountDetailsTab}>
            {accountDetailsTab === "general" ? (
              <>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div><h2 className="font-bold">البيانات الأساسية</h2><p className="mt-1 text-xs text-slate-500">رقم الحساب ثابت، ويمكن تعديل اسم الحساب والاسم الإنجليزي.</p></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-slate-700">رقم الحساب<input value={selectedAccount.number} readOnly className={`${INPUT_CLASS} mt-1.5 bg-slate-50`} dir="ltr" /></label>
                    <label className="block text-xs font-semibold text-slate-700">اسم الحساب<input required value={accountNameDraft} onChange={event => setAccountNameDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
                    {textField("الاسم بالإنجليزي", "englishName", { dir: "ltr" })}
                  </div>
                </section>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center gap-2"><MapPin className="h-4 w-4 text-cyan-800" /><h2 className="font-bold">العنوان</h2></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {textField("شارع / صندوق بريد", "street")}
                    {textField("مدينة / دولة", "cityCountry")}
                    {textField("البريد الإلكتروني", "email", { type: "email", dir: "ltr", icon: Mail })}
                    {textField("الصفحة الإلكترونية", "website", { type: "url", dir: "ltr", icon: Globe })}
                  </div>
                </section>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center gap-2"><Phone className="h-4 w-4 text-cyan-800" /><h2 className="font-bold">أرقام الهواتف والمدير</h2></div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {textField("تلفون العمل", "workPhone", { dir: "ltr" })}
                    {textField("فاكس", "fax", { dir: "ltr" })}
                    {textField("تلفون متنقل", "mobilePhone", { dir: "ltr" })}
                    {textField("تلفون منزل", "homePhone", { dir: "ltr" })}
                    {textField("اسم المدير", "managerName")}
                  </div>
                </section>
              </>
            ) : accountDetailsTab === "trading" ? (
              <>
                <section className="space-y-4 rounded-2xl border border-cyan-200 bg-cyan-50/50 p-5 shadow-sm">
                  <div><h2 className="font-bold">القوائم المالية · حساب المتاجرة</h2><p className="mt-1 text-xs leading-5 text-slate-600">صنّف هذا الحساب ليظهر رصيده في تقرير المتاجرة. الدائن يبقى دائناً والمدين يبقى مديناً.</p></div>
                  <label className="block max-w-xl text-xs font-semibold text-slate-700">بند الحساب
                    <select value={details.tradingAccountLine ?? ""} onChange={event => updateAccountDetail("tradingAccountLine", (event.target.value || null) as TradingAccountLine | null)} className={`${INPUT_CLASS} mt-1.5`}>
                      <option value="">غير مدرج في حساب المتاجرة</option>
                      {TRADING_LINES.map(line => <option key={line.value} value={line.value}>{line.label} · طبيعته {line.side === "debit" ? "مدينة" : "دائنة"}</option>)}
                    </select>
                  </label>
                </section>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div><h2 className="font-bold">بيانات الضريبة</h2><p className="mt-1 text-xs text-slate-500">نسب الضريبة والخصم تقبل قيماً من 0 إلى 100 بالمئة.</p></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {textField("رقم المشغل المرخص", "licensedOperatorNumber", { dir: "ltr" })}
                    {percentageField("نسبة خصم المصدر", "withholdingTaxRate")}
                    {textField("رقم الملف الضريبي", "taxFileNumber", { dir: "ltr" })}
                    {textField("مأمورية الضرائب المختصة", "taxAuthorityOffice")}
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4">
                    <label className="flex items-center gap-3 text-sm font-semibold text-slate-800">
                      <input type="checkbox" checked={details.vatSubject} onChange={event => updateAccountDetail("vatSubject", event.target.checked)} className="h-4 w-4 accent-cyan-800" />
                      يخضع لضريبة القيمة المضافة
                    </label>
                    <div className="mt-3 max-w-sm">{percentageField("نسبة الضريبة المضافة", "vatRate", !details.vatSubject)}</div>
                  </div>
                </section>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div><h2 className="font-bold">شريحة الأسعار والخصم التجاري</h2><p className="mt-1 text-xs text-slate-500">حدد شرائح البيع الافتراضية لهذا الحساب.</p></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-slate-700">يتبع في البيع للسعر
                      <select value={details.salesPriceTier} onChange={event => updateAccountDetail("salesPriceTier", event.target.value as AccountSalesTier)} className={`${INPUT_CLASS} mt-1.5`}>
                        {SALES_TIERS.map(tier => <option key={tier.value} value={tier.value}>{tier.label}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">ثم سعر البيع
                      <select value={details.fallbackSalesPriceTier} onChange={event => updateAccountDetail("fallbackSalesPriceTier", event.target.value as SalesPriceTier)} className={`${INPUT_CLASS} mt-1.5`}>
                        {FALLBACK_SALES_TIERS.map(tier => <option key={tier.value} value={tier.value}>{tier.label}</option>)}
                      </select>
                    </label>
                    {percentageField("الخصم التجاري", "commercialDiscount")}
                  </div>
                </section>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div><h2 className="font-bold">عملة الحساب</h2><p className="mt-1 text-xs leading-5 text-slate-500">الأرصدة المحاسبية الحالية بالشيكل؛ يظهر المقابل بعملة الحساب وفق سعر الصرف المحدد (قيمة وحدة العملة مقابل ₪).</p></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-slate-700">عملة الحساب
                      <select value={currency} onChange={event => {
                        const nextCurrency = event.target.value as AccountCurrency
                        updateAccountDetail("currency", nextCurrency)
                        if (nextCurrency === "ILS") updateAccountDetail("exchangeRate", 1)
                      }} className={`${INPUT_CLASS} mt-1.5`}>
                        {ACCOUNT_CURRENCIES.map(item => <option key={item.value} value={item.value}>{item.label} ({item.symbol})</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">سعر الصرف مقابل الشيكل
                      <input required type="number" min="0.000001" step="any" value={details.exchangeRate} disabled={currency === "ILS"}
                        onChange={event => updateAccountDetail("exchangeRate", Number(event.target.value))}
                        className={`${INPUT_CLASS} mt-1.5 disabled:bg-slate-100 disabled:text-slate-400`} dir="ltr" />
                    </label>
                  </div>
                </section>
              </>
            ) : accountDetailsTab === "financial" ? (
              <>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div><h2 className="font-bold">الحدود والائتمان</h2><p className="mt-1 text-xs text-slate-500">سقف الرصيد وفترة السداد للتنبيه والمتابعة.</p></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-slate-700">حد الائتمان ({ACCOUNT_CURRENCIES.find(item => item.value === currency)?.symbol})
                      <input type="number" min="0" step="0.01" value={details.creditLimit ?? 0}
                        onChange={event => updateAccountDetail("creditLimit", Number(event.target.value))}
                        className={`${INPUT_CLASS} mt-1.5`} dir="ltr" />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">فترة الائتمان (يوم)
                      <input type="number" min="0" step="1" value={details.creditPeriodDays ?? 0}
                        onChange={event => updateAccountDetail("creditPeriodDays", Number(event.target.value))}
                        className={`${INPUT_CLASS} mt-1.5`} dir="ltr" />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">حالة الحساب
                      <select value={details.status ?? "active"} onChange={event => updateAccountDetail("status", event.target.value as AccountStatus)} className={`${INPUT_CLASS} mt-1.5`}>
                        <option value="active">نشط</option>
                        <option value="suspended">موقوف</option>
                        <option value="collection">تحصيل</option>
                      </select>
                    </label>
                  </div>
                </section>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div><h2 className="font-bold">ربط الحسابات</h2><p className="mt-1 text-xs text-slate-500">نظّم دليل الحسابات ضمن حساب رئيسي، وحدد مركز التكلفة الافتراضي.</p></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-slate-700">الحساب الأب / الرئيسي
                      <select value={details.parentAccountId ?? ""} onChange={event => updateAccountDetail("parentAccountId", event.target.value)} className={`${INPUT_CLASS} mt-1.5`}>
                        <option value="">بدون حساب أب</option>
                        {directory.data.accounts.filter(account => account.id !== selectedAccount.id).map(account => <option key={account.id} value={account.id}>{account.number} · {account.name}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">مركز التكلفة الافتراضي
                      <input value={details.defaultCostCenter ?? ""} onChange={event => updateAccountDetail("defaultCostCenter", event.target.value)}
                        placeholder="اكتب اسم مركز التكلفة" className={`${INPUT_CLASS} mt-1.5`} />
                    </label>
                  </div>
                </section>
              </>
            ) : (
              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                  <div><h2 className="font-bold">كشف حركات الحساب</h2><p className="mt-1 text-xs text-slate-500">الرصيد الافتتاحي والقيود وحركات الصندوق المرتبطة بهذا الحساب.</p></div>
                  <span className="rounded-full bg-cyan-50 px-3 py-1.5 text-xs font-bold text-cyan-800">{accountLedger.length} حركة</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[700px] text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["التاريخ", "المرجع", "البيان", "مدين", "دائن", "الرصيد"].map(label => <th key={label} className="px-4 py-3 text-right">{label}</th>)}</tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {accountLedger.map(row => <tr key={row.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 text-xs" dir="ltr">{row.date}</td>
                        <td className="px-4 py-3 font-mono text-xs">{row.reference}</td>
                        <td className="px-4 py-3">{row.description}</td>
                        <td className="px-4 py-3 font-mono text-emerald-800">{row.debit ? formatCurrency(row.debit, "ILS") : "—"}</td>
                        <td className="px-4 py-3 font-mono text-rose-800">{row.credit ? formatCurrency(row.credit, "ILS") : "—"}</td>
                        <td className="px-4 py-3 font-mono">{formatCurrency(row.runningBalance, "ILS")}</td>
                      </tr>)}
                      {!accountLedger.length && <tr><td colSpan={6} className="px-4 py-12 text-center text-sm text-slate-500">لا توجد حركات مالية مسجلة لهذا الحساب.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
            <div className="flex justify-end">
              <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-cyan-800 px-5 py-3 text-sm font-bold text-white hover:bg-cyan-900 disabled:opacity-50"><Save className="h-4 w-4" />{busy ? "جارٍ الحفظ..." : "حفظ البيانات"}</button>
            </div>
          </form>
        </div>
      </main>
    )
  }
  return (
    <main dir="rtl" className="min-h-full bg-slate-50 p-4 text-slate-900 sm:p-7">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className={`relative overflow-hidden rounded-3xl p-6 text-white shadow-lg sm:p-8 ${section === "accounts" ? "bg-gradient-to-l from-slate-950 via-slate-900 to-cyan-950" : "bg-slate-900"}`}>
          {section === "accounts" && <><div className="pointer-events-none absolute -left-12 -top-20 h-56 w-56 rounded-full bg-cyan-400/10 blur-3xl" /><div className="pointer-events-none absolute -bottom-28 right-1/3 h-48 w-48 rounded-full bg-blue-400/10 blur-3xl" /></>}
          <div className="relative flex flex-wrap items-center justify-between gap-5">
            <div className="flex items-center gap-4">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/10 shadow-inner"><Icon className="h-7 w-7 text-cyan-200" /></span>
              <div>
                <p className="mb-1 text-[11px] font-bold tracking-widest text-cyan-200/80">الإدارة المالية · دليل الحسابات</p>
                <h1 className="text-2xl font-extrabold">{pageTitle}</h1>
                <p className="mt-1 text-sm text-slate-300">{section === "accounts" ? "نظرة واضحة على حساباتك وأرصدتها — اختر أي حساب لعرض تفاصيله." : "أرقام مستقلة لكل قسم، مع رصيد افتتاحي وسجل الحركات المحاسبية."}</p>
              </div>
            </div>
            {section === "accounts" && <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setShowTradingStatement(open => !open)} className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20"><BookOpenCheck className="h-4 w-4" />{showTradingStatement ? "إخفاء حساب المتاجرة" : "حساب المتاجرة"}</button>
              <button type="button" onClick={() => { setShowAccountForm(open => !open); setError(""); setNotice("") }}
                className="inline-flex items-center gap-2 rounded-xl bg-cyan-300 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-950/20 transition hover:-translate-y-0.5 hover:bg-cyan-200">
                <Plus className="h-4 w-4" />{showAccountForm ? "إغلاق نموذج الإضافة" : "إضافة حساب جديد"}
              </button>
            </div>}
          </div>
        </header>
        {section === "accounts" && (
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: "إجمالي الحسابات", value: accountSummary.count.toLocaleString("ar"), detail: "حساب في الدليل", tone: "text-cyan-800", tile: "bg-cyan-50", icon: BookOpenCheck },
              { label: "الأرصدة المدينة", value: formatCurrency(accountSummary.debitBalance, "ILS"), detail: "بالشيكل · مجموع الأرصدة المدينة", tone: "text-emerald-800", tile: "bg-emerald-50", icon: WalletCards },
              { label: "العملات المستخدمة", value: accountSummary.currencyCount.toLocaleString("ar"), detail: "عملات مختلفة", tone: "text-violet-800", tile: "bg-violet-50", icon: Globe },
              { label: "تصنيفات الحساب", value: accountSummary.typeCount.toLocaleString("ar"), detail: "أنواع مستخدمة", tone: "text-amber-800", tile: "bg-amber-50", icon: Users },
            ].map(card => {
              const CardIcon = card.icon
              return <article key={card.label} className="group rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-xs font-medium text-slate-500">{card.label}</p><p className={`mt-2 text-xl font-extrabold ${card.tone}`} dir="auto">{card.value}</p><p className="mt-1 text-[11px] text-slate-400">{card.detail}</p></div>
                  <span className={`rounded-xl p-2.5 ${card.tile}`}><CardIcon className={`h-5 w-5 ${card.tone}`} /></span>
                </div>
              </article>
            })}
          </section>
        )}
        {section === "accounts" && showTradingStatement && <section className="space-y-4 rounded-2xl border border-cyan-200 bg-white p-4 shadow-sm sm:p-6">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg font-extrabold text-slate-900">حساب المتاجرة</h2><p className="mt-1 text-xs leading-5 text-slate-500">الأرصدة من الحركات المرحلة للحسابات المصنّفة خلال الفترة. الأرصدة المدينة تظهر مديناً والدائنة دائنًا.</p></div>
            <span className="rounded-lg bg-cyan-50 px-3 py-2 text-xs font-bold text-cyan-900">{tradingStatementRows.reduce((sum, row) => sum + row.accounts.length, 0).toLocaleString("ar")} حساب مصنّف</span>
          </header>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-700">من تاريخ<input type="date" value={tradingDateFrom} onChange={event => setTradingDateFrom(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
            <label className="text-xs font-semibold text-slate-700">إلى تاريخ<input type="date" value={tradingDateTo} onChange={event => setTradingDateTo(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
          </div>
          {!tradingPeriodValid && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">تاريخ البداية يجب أن يسبق تاريخ النهاية.</p>}
          {tradingPeriodValid && !tradingStatementRows.some(row => row.accounts.length > 0) && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">صنّف حسابات الإيرادات والمصروفات من تفاصيل الحسابات ← بيانات المتاجرة، ثم سجّل الحركات المالية لتظهر هنا.</p>}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[850px] text-right text-xs">
              <thead className="bg-slate-50 text-slate-600"><tr>{["البند", "الحسابات المرتبطة", "مدين الفترة", "دائن الفترة", "رصيد البند الطبيعي", "الأثر على المجمل"].map(label => <th key={label} className="border-b border-slate-200 px-3 py-3 font-bold">{label}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">{tradingStatementRows.map(row => <tr key={row.value} className="align-top hover:bg-slate-50/70">
                <th scope="row" className="whitespace-nowrap px-3 py-3 font-bold text-slate-800">{row.label}<span className="mt-1 block text-[10px] font-normal text-slate-500">طبيعته {row.side === "debit" ? "مدينة" : "دائنة"}</span></th>
                <td className="max-w-[260px] px-3 py-3 text-slate-600">{row.accounts.length ? row.accounts.map(item => `${item.account.number} · ${item.account.name}`).join("، ") : "—"}</td>
                <td className="px-3 py-3 font-mono tabular-nums">{formatCurrency(row.debit, "ILS")}</td>
                <td className="px-3 py-3 font-mono tabular-nums">{formatCurrency(row.credit, "ILS")}</td>
                <td className={`px-3 py-3 font-mono font-semibold tabular-nums ${row.normalBalance < 0 ? "text-rose-700" : "text-slate-800"}`}>{formatCurrency(Math.abs(row.normalBalance), "ILS")} {row.normalBalance < 0 ? (row.side === "debit" ? "دائن" : "مدين") : row.side === "debit" ? "مدين" : "دائن"}</td>
                <td className={`px-3 py-3 font-mono font-semibold tabular-nums ${row.contribution < 0 ? "text-rose-700" : "text-emerald-800"}`}>{row.contribution < 0 ? "يخصم " : "يضاف "}{formatCurrency(Math.abs(row.contribution), "ILS")}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 ${tradingGrossResult >= 0 ? "bg-emerald-50 text-emerald-950" : "bg-rose-50 text-rose-950"}`}>
            <div><p className="text-xs font-semibold">نتيجة حساب المتاجرة للفترة</p><p className="mt-1 text-[11px]">{tradingDateFrom || "بداية الحركات"} إلى {tradingDateTo || "أحدث حركة"}</p></div>
            <p className="text-lg font-extrabold">{tradingGrossResult >= 0 ? "مجمل ربح · دائن" : "مجمل خسارة · مدين"} · {formatCurrency(Math.abs(tradingGrossResult), "ILS")}</p>
          </div>
        </section>}
        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}{duplicateSuggestion && <button type="button" onClick={() => { setNumber(duplicateSuggestion); setError(""); setDuplicateSuggestion("") }} className="mr-3 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-bold text-rose-900">استخدام الرقم {duplicateSuggestion}</button>}</div>}
        {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

        {(section !== "accounts" || showAccountForm) && <section className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
          <form onSubmit={event => void addRecord(event)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 font-bold"><Plus className="h-5 w-5 text-cyan-800" />إضافة {section === "customers" ? "زبون" : section === "suppliers" ? "مورد" : "حساب"}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold">الرقم
                <input required inputMode="numeric" pattern="[0-9]+" min="1" value={number} onChange={event => { setNumber(event.target.value); setDuplicateSuggestion(""); setError("") }} placeholder="مثال: 1" className={`${INPUT_CLASS} mt-1.5`} dir="ltr" />
              </label>
              <label className="text-xs font-semibold">الاسم
                <input required value={name} onChange={event => setName(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} />
              </label>
              {section !== "accounts" && <label className="text-xs font-semibold">رقم الهاتف
                <input value={phone} onChange={event => setPhone(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} dir="ltr" />
              </label>}
              {section === "accounts" && <label className="text-xs font-semibold">تصنيف الحساب
                <select value={accountType} onChange={event => { const selected = ACCOUNT_TYPES.find(item => item.value === event.target.value); if (selected) { setAccountType(selected.value); setOpeningSide(selected.side) } }} className={`${INPUT_CLASS} mt-1.5`}>{ACCOUNT_TYPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
              </label>}
              {section === "accounts" && <label className="text-xs font-semibold sm:col-span-2">بند حساب المتاجرة (اختياري)
                <select value={accountTradingLine} onChange={event => {
                  const line = TRADING_LINES.find(item => item.value === event.target.value)
                  setAccountTradingLine(line?.value ?? "")
                  if (line) { setAccountType(line.accountType); setOpeningSide(line.side) }
                }} className={`${INPUT_CLASS} mt-1.5`}>
                  <option value="">لا يظهر في حساب المتاجرة</option>
                  {TRADING_LINES.map(line => <option key={line.value} value={line.value}>{line.label} · طبيعته {line.side === "debit" ? "مدينة" : "دائنة"}</option>)}
                </select>
              </label>}
              {section === "accounts" && <label className="text-xs font-semibold">عملة الحساب
                <select value={accountCurrency} onChange={event => {
                  const currency = event.target.value as AccountCurrency
                  setAccountCurrency(currency)
                  if (currency === "ILS") setAccountExchangeRate("1")
                }} className={`${INPUT_CLASS} mt-1.5`}>{ACCOUNT_CURRENCIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
              </label>}
              {section === "accounts" && accountCurrency !== "ILS" && <label className="text-xs font-semibold">سعر الصرف مقابل الشيكل
                <input required type="number" min="0.000001" step="any" value={accountExchangeRate} onChange={event => setAccountExchangeRate(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} dir="ltr" />
              </label>}
              <label className="text-xs font-semibold">{section === "accounts" ? "الرصيد الافتتاحي (₪)" : "الرصيد الافتتاحي"}
                <input type="number" min="0" step="0.01" value={openingBalance} onChange={event => setOpeningBalance(event.target.value)} placeholder="0.00" className={`${INPUT_CLASS} mt-1.5`} dir="ltr" />
              </label>
              <label className="text-xs font-semibold">طبيعة الرصيد
                <select value={openingSide} onChange={event => setOpeningSide(event.target.value as BalanceSide)} className={`${INPUT_CLASS} mt-1.5`}><option value="debit">مدين — لنا / أصول ومصروفات</option><option value="credit">دائن — علينا / إيرادات والتزامات</option></select>
              </label>
            </div>
            <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-cyan-900 disabled:opacity-50"><Save className="h-4 w-4" />حفظ</button>
          </form>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-bold">{section === "accounts" ? "تصنيفات الحسابات" : "مصدر السجلات"}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">{section === "customers"
              ? "تظهر هنا الزبائن المستوردون في صفحة أرصدة الزبائن، ويمكن إضافة زبائن جدد. الأرقام اليدوية يجب ألا تتكرر مع أرقام الزبائن المستوردين."
              : section === "suppliers"
                ? "أضف الموردين وأرصدتهم الافتتاحية هنا. أرقام الموردين مستقلة عن أرقام الزبائن والحسابات."
                : "صنّف كل حساب ضمن الأصول أو الالتزامات أو حقوق الملكية أو الإيرادات أو المصروفات. الأرقام مستقلة عن أقسام الزبائن والموردين."}</p>
            {section === "accounts" && <ul className="mt-4 grid grid-cols-2 gap-2 text-xs text-slate-600">{ACCOUNT_TYPES.map(item => <li key={item.value} className="rounded-lg bg-slate-50 px-3 py-2">{item.label} · طبيعته {item.side === "debit" ? "مدينة" : "دائنة"}</li>)}</ul>}
          </section>
        </section>}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="font-bold">{section === "accounts" ? "الحسابات المسجلة" : pageTitle} <span className="mr-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">{visibleRows.length}{section === "accounts" && visibleRows.length !== currentRows.length ? ` / ${currentRows.length}` : ""}</span></h2>
              {section === "accounts" && <p className="mt-1 text-xs text-slate-500">اضغط على أي حساب لفتح ملفه وتعديل بياناته.</p>}
            </div>
            <span className="text-xs text-slate-500">{section === "customers" ? `${importedCustomerNumbers.size} من كشف الأرصدة` : "مرتبة حسب الرقم"}</span>
            {section === "accounts" && (
              <div className="grid w-full gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
                <label className="relative block">
                  <Search className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-400" />
                  <input value={accountSearch} onChange={event => setAccountSearch(event.target.value)} placeholder="ابحث برقم الحساب أو اسمه" className={`${INPUT_CLASS} pr-9`} />
                </label>
                <select value={accountTypeFilter} onChange={event => setAccountTypeFilter(event.target.value as AccountType | "all")} className={INPUT_CLASS}>
                  <option value="all">كل أنواع الحسابات</option>
                  {ACCOUNT_TYPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className={`w-full ${section === "accounts" ? "min-w-[1000px] border-separate border-spacing-y-1 px-2" : "min-w-[700px]"} text-sm`}>
              <thead className={section === "accounts" ? "bg-gradient-to-l from-slate-50 to-white text-slate-500" : "bg-slate-50"}><tr>{(section === "accounts"
                ? ["رقم الحساب", "اسم الحساب", "الرصيد بعملة الحساب", "الرصيد بالعملة المحلية", "العملة", "نوع الحساب", ""]
                : section === "suppliers"
                  ? ["الرقم", "الاسم", "الهاتف", "الرصيد الافتتاحي", "الرصيد الحالي", "الطبيعة", "إجراءات"]
                  : ["الرقم", "الاسم", "الهاتف", "الرصيد الافتتاحي", "الرصيد الحالي", "الطبيعة"]).map(label => <th key={label} className="px-4 py-3 text-right text-[11px] font-bold">{label}</th>)}</tr></thead>
              <tbody className={section === "accounts" ? "" : "divide-y"}>
                {visibleRows.map(row => {
                  const balance = accountBalances.get(`${currentKind}:${row.id}`) ?? {
                    debit: row.openingSide === "debit" ? row.openingBalance : 0,
                    credit: row.openingSide === "credit" ? row.openingBalance : 0,
                  }
                  const isAccount = "type" in row
                  const source = "source" in row ? row.source : null
                  const net = balance.debit - balance.credit
                  if (section === "accounts" && "type" in row) {
                    const details = accountDetails(row)
                    return (
                      <tr key={row.id} role="button" tabIndex={0} aria-label={`فتح تفاصيل الحساب ${row.number} ${row.name}`}
                        onClick={() => openAccountDetails(row)}
                        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openAccountDetails(row) } }}
                        className="group cursor-pointer rounded-2xl bg-white text-slate-700 shadow-sm outline-none transition duration-150 hover:bg-cyan-50/70 hover:shadow-md focus-visible:ring-2 focus-visible:ring-cyan-600">
                        <td className="rounded-r-xl border-y border-r border-slate-100 px-4 py-3.5">
                          <span className="inline-flex min-w-16 items-center justify-center rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-700 transition group-hover:bg-white">{row.number}</span>
                        </td>
                        <td className="border-y border-slate-100 px-4 py-3.5">
                          <span className="block font-bold text-slate-900">{row.name}</span>
                          {details.englishName && <span className="mt-0.5 block text-[11px] text-slate-400" dir="ltr">{details.englishName}</span>}
                        </td>
                        <td className="border-y border-slate-100 px-4 py-3.5 font-mono font-semibold text-slate-700" dir="ltr">{formatCurrency(details.currency === "ILS" ? net : net / details.exchangeRate, details.currency)}</td>
                        <td className="border-y border-slate-100 px-4 py-3.5 font-mono text-xs text-slate-500" dir="ltr">{formatCurrency(net, "ILS")}</td>
                        <td className="border-y border-slate-100 px-4 py-3.5"><span className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">{ACCOUNT_CURRENCIES.find(item => item.value === details.currency)?.label}</span></td>
                        <td className="border-y border-slate-100 px-4 py-3.5"><span className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ring-1 ${accountTypeStyle(row.type)}`}>{accountTypeLabel(row.type)}</span></td>
                        <td className="rounded-l-xl border-y border-l border-slate-100 px-4 py-3.5">
                          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold text-cyan-800 transition group-hover:bg-cyan-100/70"><ArrowRight className="h-3.5 w-3.5" />التفاصيل</span>
                        </td>
                      </tr>
                    )
                  }
                  return <tr key={row.id} className={section === "suppliers" ? "hover:bg-cyan-50/50" : undefined}>
                    <td className="px-4 py-3 font-bold">{row.number}</td><td className="px-4 py-3">{row.name}{source === "existing" && <span className="mr-2 rounded-full bg-cyan-50 px-2 py-1 text-[10px] text-cyan-800">من كشف الزبائن</span>}</td>
                    <td className="px-4 py-3">{row.phone || "—"}</td>
                    <td className="px-4 py-3 font-mono" dir="ltr">{formatAmount(row.openingBalance)} {row.openingSide === "debit" ? "مدين" : "دائن"}</td>
                    <td className="px-4 py-3 font-mono" dir="ltr">{formatAmount(Math.abs(net))} {net >= 0 ? "مدين" : "دائن"}</td>
                    <td className="px-4 py-3">{formatAmount(balance.debit)} مدين / {formatAmount(balance.credit)} دائن</td>
                    {section === "suppliers" && "number" in row && <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" onClick={() => showPartyMovements(row)} className="rounded-lg bg-cyan-50 px-2.5 py-1.5 text-xs font-bold text-cyan-800 hover:bg-cyan-100">الحركات والفواتير</button>
                        <button type="button" onClick={() => openSupplierEditor(row)} aria-label={`تعديل المورد ${row.name}`} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                        <button type="button" onClick={() => void deleteSupplier(row)} aria-label={`حذف المورد ${row.name}`} disabled={busy} className="rounded-lg p-2 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </td>}
                  </tr>
                })}
                {!visibleRows.length && <tr><td colSpan={section === "accounts" || section === "suppliers" ? 7 : 6} className="px-4 py-12 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center">
                    <span className="rounded-2xl bg-slate-100 p-3 text-slate-400"><BookOpenCheck className="h-6 w-6" /></span>
                    <p className="mt-3 text-sm font-bold text-slate-700">{section === "accounts" && currentRows.length ? "لا توجد حسابات مطابقة للبحث أو التصنيف" : "لا توجد سجلات بعد"}</p>
                    <p className="mt-1 text-xs text-slate-500">{section === "accounts" && currentRows.length ? "جرّب تغيير كلمات البحث أو اختيار نوع آخر." : "أضف أول سجل من النموذج."}</p>
                    {section === "accounts" && !currentRows.length && <button type="button" onClick={() => setShowAccountForm(true)} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-cyan-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-cyan-900"><Plus className="h-4 w-4" />إضافة أول حساب</button>}
                  </div>
                </td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {(section === "customers" || section === "suppliers") && (
          <>
            <form onSubmit={event => void addMovement(event)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div><h2 className="font-bold">تسجيل حركة مالية لل{section === "customers" ? "زبون" : "مورد"}</h2><p className="mt-1 text-xs leading-5 text-slate-500">كل حركة تُسجل كقيد مزدوج. الفاتورة والسندات العادية تُوازن تلقائيًا، أما سند القيد فيتطلب تساوي مجموع المدين والدائن.</p></div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs font-semibold">ال{section === "customers" ? "زبون" : "مورد"}
                  <select required value={selectedPartyId} onChange={event => setSelectedPartyId(event.target.value)} className={`${INPUT_CLASS} mt-1.5`}>
                    <option value="">اختر...</option>{transactionParties.map(party => <option key={party.id} value={party.id}>{party.number} · {party.name}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold">نوع الحركة
                  <select value={movementType} onChange={event => setMovementType(event.target.value as MovementType)} className={`${INPUT_CLASS} mt-1.5`}>
                    <option value="invoice">فاتورة</option><option value="receipt">سند قبض</option><option value="payment">سند صرف</option><option value="journal">سند قيد متوازن</option>
                  </select>
                </label>
                <label className="text-xs font-semibold">التاريخ
                  <input required type="date" value={movementDate} onChange={event => setMovementDate(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} />
                </label>
                <label className="text-xs font-semibold">رقم المرجع
                  <input value={movementReference} onChange={event => setMovementReference(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} />
                </label>
              </div>
              <label className="block text-xs font-semibold">البيان
                <input value={movementDescription} onChange={event => setMovementDescription(event.target.value)} placeholder={movementTypeLabel(movementType)} className={`${INPUT_CLASS} mt-1.5`} />
              </label>
              {movementType !== "journal" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-semibold">الحساب المقابل
                    <select required value={counterAccount} onChange={event => setCounterAccount(event.target.value)} className={`${INPUT_CLASS} mt-1.5`}>
                      <option value="">اختر حسابًا أو صندوقًا...</option>
                      {directory.data.accounts.length > 0 && <optgroup label="الحسابات العامة">{directory.data.accounts.map(account => <option key={account.id} value={`account|${account.id}`}>{account.number} · {account.name} ({accountTypeLabel(account.type)})</option>)}</optgroup>}
                      {cashbox.boxes.length > 0 && <optgroup label="الصناديق">{cashbox.boxes.map(box => <option key={box.id} value={`cashbox|${box.id}`}>صندوق {box.number} · {box.name}</option>)}</optgroup>}
                    </select>
                  </label>
                  <label className="text-xs font-semibold">المبلغ
                    <input required type="number" min="0.01" step="0.01" value={movementAmount} onChange={event => setMovementAmount(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} dir="ltr" />
                  </label>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between"><h3 className="text-sm font-bold">سطور القيد</h3><button type="button" onClick={() => setJournalLines(current => [...current, { id: createId(), account: "", debit: "", credit: "" }])} className="inline-flex items-center gap-1 rounded-lg bg-cyan-50 px-3 py-2 text-xs font-semibold text-cyan-800"><Plus className="h-3.5 w-3.5" />إضافة سطر</button></div>
                  {journalLines.map((line, index) => <div key={line.id} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[minmax(0,1.6fr)_1fr_1fr_auto] sm:items-end">
                    <label className="text-xs font-semibold">الحساب
                      <select required value={line.account} onChange={event => setJournalLines(current => current.map(item => item.id === line.id ? { ...item, account: event.target.value } : item))} className={`${INPUT_CLASS} mt-1`}>
                        <option value="">اختر حسابًا...</option>{journalAccountOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-semibold">مدين
                      <input type="number" min="0" step="0.01" value={line.debit} onChange={event => setJournalLines(current => current.map(item => item.id === line.id ? { ...item, debit: event.target.value, credit: event.target.value ? "" : item.credit } : item))} className={`${INPUT_CLASS} mt-1`} dir="ltr" />
                    </label>
                    <label className="text-xs font-semibold">دائن
                      <input type="number" min="0" step="0.01" value={line.credit} onChange={event => setJournalLines(current => current.map(item => item.id === line.id ? { ...item, credit: event.target.value, debit: event.target.value ? "" : item.debit } : item))} className={`${INPUT_CLASS} mt-1`} dir="ltr" />
                    </label>
                    {journalLines.length > 2 && <button type="button" onClick={() => setJournalLines(current => current.filter(item => item.id !== line.id))} className="rounded-lg px-3 py-2 text-xs text-rose-700 hover:bg-rose-50">حذف السطر {index + 1}</button>}
                  </div>)}
                  <p className={`text-sm font-bold ${Math.abs(draftDebitTotal - draftCreditTotal) < 0.005 && draftDebitTotal > 0 ? "text-emerald-800" : "text-rose-800"}`}>إجمالي المدين: {formatAmount(draftDebitTotal)} · إجمالي الدائن: {formatAmount(draftCreditTotal)} · الفرق: {formatAmount(Math.abs(draftDebitTotal - draftCreditTotal))}</p>
                </div>
              )}
              <button type="submit" disabled={busy || !selectedParty} className="rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-cyan-900 disabled:opacity-50">حفظ الحركة والقيد</button>
            </form>

            <section id="party-movement-history" className="scroll-mt-24 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h2 className="font-bold">كشف حركات ال{section === "customers" ? "زبون" : "مورد"} ({displayedMovementHistory.length})</h2><p className="mt-1 text-xs text-slate-500">{selectedParty ? `${selectedParty.number} · ${selectedParty.name}` : "اختر طرفًا لتصفية حركاته."}</p></div>
                  <div className="flex flex-wrap gap-1.5">
                    {([
                      ["all", "الكل"],
                      ["invoice", "الفواتير"],
                      ["receipt", "سندات القبض"],
                      ["payment", "سندات الصرف"],
                      ["journal", "سندات القيد"],
                    ] as const).map(([filter, label]) => <button key={filter} type="button" onClick={() => setMovementFilter(filter)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-bold ${movementFilter === filter ? "bg-cyan-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{label}</button>)}
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-sm"><thead className="bg-slate-50"><tr>{["التاريخ", "النوع", "رقم المرجع", "البيان", "مدين", "دائن", "المبلغ", ...(section === "suppliers" ? ["إجراءات"] : [])].map(label => <th key={label} className="px-4 py-3 text-right">{label}</th>)}</tr></thead><tbody className="divide-y">{displayedMovementHistory.map(movement => {
                const partyLine = movement.lines.find(line => line.accountKind === currentKind && line.accountId === movement.partyId)
                return <tr key={movement.id}><td className="px-4 py-3" dir="ltr">{movement.date}</td><td className="px-4 py-3">{movementTypeLabel(movement.type)}</td><td className="px-4 py-3 font-mono">{movement.reference}</td><td className="px-4 py-3">{movement.description}</td><td className="px-4 py-3 font-mono">{partyLine?.debit ? formatAmount(partyLine.debit) : "—"}</td><td className="px-4 py-3 font-mono">{partyLine?.credit ? formatAmount(partyLine.credit) : "—"}</td><td className="px-4 py-3 font-mono">{formatAmount(movement.amount)}</td>
                  {section === "suppliers" && <td className="px-4 py-2"><div className="flex gap-1">
                    <button type="button" onClick={() => openMovementEditor(movement)} aria-label={`تعديل ${movementTypeLabel(movement.type)} ${movement.reference}`} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                    <button type="button" onClick={() => void deleteMovement(movement)} aria-label={`حذف ${movementTypeLabel(movement.type)} ${movement.reference}`} disabled={busy} className="rounded-lg p-2 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                  </div></td>}
                </tr>
              })}{!displayedMovementHistory.length && <tr><td colSpan={section === "suppliers" ? 8 : 7} className="px-4 py-8 text-center text-sm text-slate-500">{movementHistory.length ? "لا توجد حركات من هذا النوع." : "لا توجد حركات مالية مسجلة لهذا الطرف."}</td></tr>}</tbody></table></div>
            </section>
            {section === "suppliers" && selectedParty && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b px-5 py-4"><h2 className="font-bold">فواتير المحروقات المرتبطة بالمورد ({selectedSupplierFuelInvoices.length})</h2><p className="mt-1 text-xs text-slate-500">فواتير المشتريات المسجلة في منصة المحروقات لهذا المورد.</p></div>
              {fuelInvoiceError && <p role="alert" className="m-4 rounded-lg bg-rose-50 p-3 text-xs text-rose-800">تعذر عرض فواتير المحروقات: {fuelInvoiceError}</p>}
              <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-slate-50"><tr>{["التاريخ", "رقم الفاتورة", "الصنف", "الكمية", "سعر الوحدة", "الإجمالي", "التفاصيل"].map(label => <th key={label} className="px-4 py-3 text-right text-xs">{label}</th>)}</tr></thead><tbody className="divide-y">
                {selectedSupplierFuelInvoices.map(invoice => <tr key={invoice.id}>
                  <td className="px-4 py-3" dir="ltr">{invoice.date}</td><td className="px-4 py-3 font-mono">{invoice.invoiceNumber || "—"}</td><td className="px-4 py-3">{invoice.product || "—"}</td>
                  <td className="px-4 py-3 font-mono">{formatAmount(invoice.quantity)}</td><td className="px-4 py-3 font-mono">{formatAmount(invoice.unitPrice)} ₪</td>
                  <td className="px-4 py-3 font-mono">{formatAmount(invoice.quantity * invoice.unitPrice)} ₪</td>
                  <td className="px-4 py-2"><button type="button" disabled={!onOpenFuelInvoice} onClick={() => onOpenFuelInvoice?.(invoice.id)} className="rounded-lg bg-cyan-50 px-3 py-2 text-xs font-bold text-cyan-800 hover:bg-cyan-100 disabled:opacity-50">فتح الفاتورة وتعديلها</button></td>
                </tr>)}
                {!selectedSupplierFuelInvoices.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500">لا توجد فواتير محروقات مرتبطة بهذا المورد.</td></tr>}
              </tbody></table></div>
            </section>}
            {section === "suppliers" && selectedParty && selectedSupplierLegacyEntries.length > 0 && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b px-5 py-4"><h2 className="font-bold">سندات القبض والصرف القديمة ({selectedSupplierLegacyEntries.length})</h2><p className="mt-1 text-xs text-slate-500">سندات الصندوق المرتبطة بالمورد وغير المسجلة كحركة جديدة.</p></div>
              <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-sm"><thead className="bg-slate-50"><tr>{["التاريخ", "نوع السند", "الصندوق", "البيان", "المبلغ", "إجراءات"].map(label => <th key={label} className="px-4 py-3 text-right text-xs">{label}</th>)}</tr></thead><tbody className="divide-y">
                {selectedSupplierLegacyEntries.map(entry => {
                  const box = cashbox.boxes.find(item => item.id === entry.boxId)
                  return <tr key={entry.id}>
                    <td className="px-4 py-3" dir="ltr">{entry.date}</td><td className="px-4 py-3">{entry.debit ? "سند قبض" : "سند صرف"}</td>
                    <td className="px-4 py-3">{box ? `${box.number} · ${box.name}` : "صندوق غير موجود"}</td><td className="px-4 py-3">{entry.note || "—"}</td>
                    <td className="px-4 py-3 font-mono">{formatAmount(entry.debit || entry.credit)} ₪</td>
                    <td className="px-4 py-2"><div className="flex gap-1">
                      <button type="button" onClick={() => openLegacyEntryEditor(entry)} aria-label="تعديل سند الصندوق" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                      <button type="button" onClick={() => void deleteLegacyEntry(entry)} aria-label="حذف سند الصندوق" disabled={busy} className="rounded-lg p-2 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                    </div></td>
                  </tr>
                })}
              </tbody></table></div>
            </section>}
          </>
        )}

        {section === "accounts" && (
          <>
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <h2 className="flex items-center gap-2 font-bold text-amber-950"><CircleAlert className="h-5 w-5" />ترحيل حركات الصندوق القديمة ({unmappedEntries.length})</h2>
              <p className="mt-1 text-xs leading-5 text-amber-900">الحركات القديمة محفوظة كما هي. اربط كل حركة بحسابها حتى تظهر كقيد مزدوج في دفتر اليومية. لا يتغير المبلغ أو التاريخ أو الملاحظة.</p>
              {unmappedEntries.length > 0 && <div className="mt-4 space-y-3">{unmappedEntries.map(entry => (
                <div key={entry.id} className="grid gap-2 rounded-xl border border-amber-200 bg-white p-3 sm:grid-cols-[minmax(0,1fr)_minmax(220px,1fr)_auto] sm:items-center">
                  <p className="text-xs leading-5">{entry.date} · {entry.debit ? "قبض" : "صرف"} · {entry.person} · <b>{formatAmount(entry.debit || entry.credit)} ₪</b></p>
                  <select value={mappingSelection[entry.id] ?? ""} onChange={event => setMappingSelection(current => ({ ...current, [entry.id]: event.target.value }))} className={INPUT_CLASS}>
                    <option value="">اختر الزبون أو المورد أو الحساب...</option>
                    {directory.customers.map(item => <option key={`customer:${item.id}`} value={`customer|${item.id}`}>زبون {item.number} · {item.name}</option>)}
                    {directory.data.suppliers.map(item => <option key={`supplier:${item.id}`} value={`supplier|${item.id}`}>مورد {item.number} · {item.name}</option>)}
                    {directory.data.accounts.map(item => <option key={`account:${item.id}`} value={`account|${item.id}`}>حساب {item.number} · {item.name}</option>)}
                  </select>
                  <button type="button" disabled={busy || !mappingSelection[entry.id]} onClick={() => void saveLegacyMapping(entry)} className="rounded-xl bg-amber-800 px-3 py-2.5 text-xs font-bold text-white disabled:opacity-50">ربط الحركة</button>
                </div>
              ))}</div>}
              {!unmappedEntries.length && <p className="mt-3 text-sm text-emerald-800">تم ربط كل حركات الصندوق بحسابات.</p>}
            </section>
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b px-5 py-4"><h2 className="font-bold">دفتر قيود الصندوق ({journalRows.length})</h2><p className="mt-1 text-xs text-slate-500">كل حركة مرتبطة تسجل طرفًا مدينًا وآخر دائنًا بنفس المبلغ. تظهر الأرصدة الافتتاحية كقيود مقابلة.</p></div>
              <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-slate-50"><tr>{["التاريخ", "المرجع", "البيان", "مدين", "دائن", "المبلغ"].map(label => <th key={label} className="px-4 py-3 text-right">{label}</th>)}</tr></thead><tbody className="divide-y">{journalRows.map(row => <tr key={row.id}><td className="px-4 py-3" dir="ltr">{row.date}</td><td className="px-4 py-3 font-mono">{row.reference}</td><td className="px-4 py-3">{row.description}</td><td className="px-4 py-3">{row.debitAccount}</td><td className="px-4 py-3">{row.creditAccount}</td><td className="px-4 py-3 font-mono" dir="ltr">{formatAmount(row.amount)} ₪</td></tr>)}{!journalRows.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">لا توجد قيود مرتبطة بعد.</td></tr>}</tbody></table></div>
            </section>
          </>
        )}
      </div>
      {editingSupplier && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setEditingSupplier(null) }}>
        <form role="dialog" aria-modal="true" aria-labelledby="edit-supplier-title" onSubmit={event => void saveSupplierChanges(event)} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div><h2 id="edit-supplier-title" className="text-lg font-bold">تعديل بيانات المورد</h2><p className="mt-1 text-xs text-slate-500">رقم المورد {editingSupplier.number} ثابت؛ الاسم الجديد سيظهر في حركاته المرتبطة.</p></div>
            <button type="button" onClick={() => setEditingSupplier(null)} aria-label="إغلاق" disabled={busy} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
          </div>
          <label className="block text-xs font-semibold">اسم المورد<input required value={supplierNameDraft} onChange={event => setSupplierNameDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
          <label className="block text-xs font-semibold">رقم الهاتف<input value={supplierPhoneDraft} onChange={event => setSupplierPhoneDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} dir="ltr" /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold">الرصيد الافتتاحي<input type="number" min="0" step="0.01" value={supplierOpeningBalanceDraft} onChange={event => setSupplierOpeningBalanceDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} dir="ltr" /></label>
            <label className="block text-xs font-semibold">طبيعة الرصيد<select value={supplierOpeningSideDraft} onChange={event => setSupplierOpeningSideDraft(event.target.value as BalanceSide)} className={`${INPUT_CLASS} mt-1.5`}><option value="debit">مدين — لنا</option><option value="credit">دائن — علينا</option></select></label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setEditingSupplier(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 disabled:opacity-50">إلغاء</button>
            <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"><Save className="h-4 w-4" />حفظ التعديلات</button>
          </div>
        </form>
      </div>}
      {editingMovement && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setEditingMovement(null) }}>
        <form role="dialog" aria-modal="true" aria-labelledby="edit-movement-title" onSubmit={event => void saveMovementChanges(event)} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div><h2 id="edit-movement-title" className="text-lg font-bold">تعديل {movementTypeLabel(editingMovement.type)}</h2><p className="mt-1 text-xs text-slate-500">يتم تحديث القيد وحركة الصندوق المرتبطة معًا.</p></div>
            <button type="button" onClick={() => setEditingMovement(null)} aria-label="إغلاق" disabled={busy} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
          </div>
          <label className="block text-xs font-semibold">التاريخ<input required type="date" value={movementDateDraft} onChange={event => setMovementDateDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
          <label className="block text-xs font-semibold">رقم المرجع<input required value={movementReferenceDraft} onChange={event => setMovementReferenceDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
          <label className="block text-xs font-semibold">البيان<input required value={movementDescriptionDraft} onChange={event => setMovementDescriptionDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
          <label className="block text-xs font-semibold">المبلغ
            <input type="number" min="0.01" step="0.01" required disabled={editingMovement.type === "journal"} value={movementAmountDraft} onChange={event => setMovementAmountDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5 disabled:bg-slate-100`} dir="ltr" />
            {editingMovement.type === "journal" && <span className="mt-1 block font-normal text-slate-500">مبلغ سند القيد المتوازن ثابت من هنا حتى لا يختل توازن القيد.</span>}
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setEditingMovement(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 disabled:opacity-50">إلغاء</button>
            <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"><Save className="h-4 w-4" />حفظ الحركة</button>
          </div>
        </form>
      </div>}
      {editingLegacyEntry && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setEditingLegacyEntry(null) }}>
        <form role="dialog" aria-modal="true" aria-labelledby="edit-legacy-voucher-title" onSubmit={event => void saveLegacyEntryChanges(event)} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div><h2 id="edit-legacy-voucher-title" className="text-lg font-bold">تعديل سند الصندوق القديم</h2><p className="mt-1 text-xs text-slate-500">{editingLegacyEntry.debit ? "سند قبض" : "سند صرف"} · {editingLegacyEntry.person}</p></div>
            <button type="button" onClick={() => setEditingLegacyEntry(null)} aria-label="إغلاق" disabled={busy} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
          </div>
          <label className="block text-xs font-semibold">التاريخ<input required type="date" value={legacyDateDraft} onChange={event => setLegacyDateDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
          <label className="block text-xs font-semibold">البيان<input value={legacyNoteDraft} onChange={event => setLegacyNoteDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} /></label>
          <label className="block text-xs font-semibold">المبلغ<input required type="number" min="0.01" step="0.01" value={legacyAmountDraft} onChange={event => setLegacyAmountDraft(event.target.value)} className={`${INPUT_CLASS} mt-1.5`} dir="ltr" /></label>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setEditingLegacyEntry(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 disabled:opacity-50">إلغاء</button>
            <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"><Save className="h-4 w-4" />حفظ السند</button>
          </div>
        </form>
      </div>}
    </main>
  )
}
