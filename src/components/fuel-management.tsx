"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Archive, Copy, FileText, Fuel, Pencil, Plus, Printer, Search, ShoppingCart, Trash2, X } from "lucide-react"
import {
  centralStorageEnabled,
  centralStorageGet,
  centralStorageSet,
  deleteStoredFile,
  fetchStoredFile,
  uploadStoredFile,
} from "../lib/central-storage"
import { loadAccountingDirectory, nextAvailableNumber, saveAccountingData, type AccountingDirectory, type PartyAccount } from "../lib/accounting"
import { TASWIYAH_LOGO_PATH } from "../lib/report-branding"
import { useGlobalLoading } from "./global-loading"

type FuelType = "diesel" | "gasoline" | "engine_oil" | "other"

type FuelInvoice = {
  id: string
  invoiceNumber: string
  supplier: string
  supplierId?: string
  date: string
  fuelType: FuelType
  product: string
  quantity: number
  unitPrice: number
  paidBy: string
  receivedBy: string
  location: string
  debtSettlementReceiptId?: string
  debtSettlementAmount?: number
  receivableSettlementAllocations?: FuelReceivableSettlementAllocation[]
  receivableSettlementAmount?: number
  archiveFileId?: string
  archiveFileName?: string
  archiveMimeType?: string
  archiveDataUrl?: string
}

type FuelReceivableSettlementAllocation = { withdrawalId: string; amount: number }

type FuelWithdrawal = {
  id: string
  invoiceId: string
  saleId?: string
  creditReceiptId?: string
  debtPaymentId?: string
  heldFuelBalanceId?: string
  settledDebtAmount?: number
  newReceivableAmount?: number
  date: string
  quantity: number
  withdrawnBy: string
  purpose: string
  beneficiary: string
  notes?: string
}

type FuelCustomer = {
  id: string
  number: string
  name: string
  phone: string
  openingBalance: number
  openingSide: "debit" | "credit"
  createdAt: string
}

type FuelSale = {
  id: string
  withdrawalId: string
  movementId?: string
  invoiceId: string
  customerId: string
  customerNumber: string
  customerName: string
  incomeAccountId?: string
  date: string
  quantity: number
  unitPrice: number
  amount: number
}

type FuelCreditReceipt = {
  id: string
  supplier: string
  date: string
  fuelType: FuelType
  product: string
  quantity: number
  unitPrice: number
  includeInStock: boolean
  notes: string
}

type FuelDebtPayment = {
  id: string
  receiptId: string
  date: string
  amount: number
  notes: string
  method?: "cash" | "fuel" | "invoice"
  quantity?: number
  unitPrice?: number
  stockSource?: string
  invoiceId?: string
}
type FuelHeldBalance = {
  id: string
  receiptId?: string
  sourceInvoiceId?: string
  heldAt?: string
  date: string
  fuelType: FuelType
  product: string
  quantity: number
  unitPrice: number
  notes: string
}
type FuelData = {
  invoices: FuelInvoice[]
  withdrawals: FuelWithdrawal[]
  customers?: FuelCustomer[]
  sales?: FuelSale[]
  creditReceipts?: FuelCreditReceipt[]
  debtPayments?: FuelDebtPayment[]
  heldFuelBalances?: FuelHeldBalance[]
}
type InvoiceDraft = Omit<FuelInvoice, "id" | "archiveFileId" | "archiveFileName" | "archiveMimeType" | "archiveDataUrl" | "receivableSettlementAllocations"> & { id?: string }
type WithdrawalDraft = Omit<FuelWithdrawal, "id"> & { id?: string }
type CreditDraft = Omit<FuelCreditReceipt, "id"> & { id?: string }
type DebtPaymentDraft = Omit<FuelDebtPayment, "id" | "amount"> & { id?: string; amount: number; method: "cash" | "fuel" }
type HeldBalanceDraft = Omit<FuelHeldBalance, "id"> & { id?: string }
type HeldFuelUsageDraft = { id?: string; balanceId: string; date: string; quantity: number; notes: string }
type FuelSaleDraft = { invoiceId: string; customerId: string; date: string; quantity: number; unitPrice: number }
type FuelCustomerDraft = { number: string; name: string; phone: string }
type SupplierAccountSelection = { supplierId?: string; name: string }
type SupplierDraft = { number: string; name: string; phone: string }
type FuelSummaryMetric = "received" | "withdrawn" | "remaining" | "debt"
type FuelStockSource = { value: string; fuelType: FuelType; supplier: string; product: string; available: number }
type Tab = "dashboard" | "invoices" | "sales" | "withdrawals" | "debts" | "report"

const FUEL_TYPES: Array<{ value: FuelType; label: string }> = [
  { value: "diesel", label: "سولار" },
  { value: "gasoline", label: "بنزين" },
  { value: "engine_oil", label: "زيت محرك" },
  { value: "other", label: "محروقات أخرى" },
]
const EMPTY_DATA: FuelData = { invoices: [], withdrawals: [], creditReceipts: [], debtPayments: [], heldFuelBalances: [] }

function createId() {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function emptyInvoiceDraft(): InvoiceDraft {
  const today = new Date().toISOString().slice(0, 10)
  return {
    invoiceNumber: "",
    supplier: "",
    date: today,
    fuelType: "diesel",
    product: "",
    quantity: 0,
    unitPrice: 0,
    paidBy: "",
    receivedBy: "",
    location: "",
    receivableSettlementAmount: undefined,
  }
}

function emptyWithdrawalDraft(invoiceId = ""): WithdrawalDraft {
  return {
    invoiceId,
    date: new Date().toISOString().slice(0, 10),
    quantity: 0,
    withdrawnBy: "",
    purpose: "",
    beneficiary: "",
  }
}

function emptyCreditDraft(): CreditDraft {
  return {
    supplier: "",
    date: new Date().toISOString().slice(0, 10),
    fuelType: "diesel",
    product: "سولار",
    quantity: 0,
    unitPrice: 0,
    includeInStock: true,
    notes: "",
  }
}

function toHundredths(value: number) {
  return Math.round((value + Number.EPSILON) * 100)
}

function formatQuantity(value: number) {
  return new Intl.NumberFormat("ar", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value)
}

function formatMoney(value: number) {
  return new Intl.NumberFormat("ar", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function fuelLabel(value: FuelType) {
  return FUEL_TYPES.find(type => type.value === value)?.label ?? "محروقات أخرى"
}

function normalizeSupplierName(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("ar")
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("تعذر قراءة ملف الفاتورة."))
    reader.onerror = () => reject(reader.error ?? new Error("تعذر قراءة ملف الفاتورة."))
    reader.readAsDataURL(file)
  })
}

function remainingFor(invoice: FuelInvoice, withdrawals: FuelWithdrawal[], heldBalances: FuelHeldBalance[] = []) {
  const withdrawn = withdrawals
    .filter(item => item.invoiceId === invoice.id)
    .reduce((sum, item) => sum + toHundredths(item.quantity), 0)
  const heldAtOtherLocations = heldBalances
    .filter(balance => balance.sourceInvoiceId === invoice.id)
    .reduce((sum, balance) => sum + toHundredths(balance.quantity), 0)
  return Math.max(0, toHundredths(invoice.quantity) - withdrawn - heldAtOtherLocations) / 100
}

function creditAmount(receipt: FuelCreditReceipt) {
  return Math.round(receipt.quantity * receipt.unitPrice * 100) / 100
}

function unpaidForReceipt(
  receipt: FuelCreditReceipt,
  payments: FuelDebtPayment[],
  heldFuelUsage: FuelWithdrawal[] = [],
  exceptInvoiceId?: string,
) {
  const paid = payments
    .filter(payment => payment.receiptId === receipt.id && (!exceptInvoiceId || payment.invoiceId !== exceptInvoiceId))
    .reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) / 100
    + heldFuelUsage
      .filter(item => item.creditReceiptId === receipt.id)
      .reduce((sum, item) => sum + Math.round((item.settledDebtAmount ?? 0) * 100), 0) / 100
  return Math.max(0, Math.round((creditAmount(receipt) - paid) * 100) / 100)
}

function heldBalanceRemaining(balance: FuelHeldBalance, withdrawals: FuelWithdrawal[]) {
  const used = withdrawals
    .filter(item => item.heldFuelBalanceId === balance.id)
    .reduce((sum, item) => sum + toHundredths(item.quantity), 0)
  return Math.max(0, toHundredths(balance.quantity) - used) / 100
}

function remainingForCredit(receipt: FuelCreditReceipt, withdrawals: FuelWithdrawal[]) {
  const withdrawn = withdrawals
    .filter(item => item.creditReceiptId === receipt.id && !item.heldFuelBalanceId)
    .reduce((sum, item) => sum + toHundredths(item.quantity), 0)
  return Math.max(0, toHundredths(receipt.quantity) - withdrawn) / 100
}

function inputClass() {
  return "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100"
}

function labelClass() {
  return "block space-y-1.5 text-xs font-semibold text-slate-700"
}

export function FuelManagement({ username }: { username: string }) {
  const normalizedUsername = username.normalize("NFKC").trim().toLocaleLowerCase("en-US")
  const storageKey = `fuel_inventory:${normalizedUsername}`
  const [data, setData] = useState<FuelData>(EMPTY_DATA)
  const dataRef = useRef<FuelData>(EMPTY_DATA)
  const busyRef = useRef(false)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [tab, setTab] = useState<Tab>("dashboard")
  const [summaryDialog, setSummaryDialog] = useState<{ fuelType: FuelType; metric: FuelSummaryMetric } | null>(null)
  const [recordJump, setRecordJump] = useState<{ tab: Tab; elementId: string } | null>(null)
  const [supplierDirectory, setSupplierDirectory] = useState<AccountingDirectory | null>(null)
  const [supplierDirectoryError, setSupplierDirectoryError] = useState("")
  const [supplierAccount, setSupplierAccount] = useState<SupplierAccountSelection | null>(null)
  const [supplierDraft, setSupplierDraft] = useState<SupplierDraft | null>(null)
  const [invoiceDetailsId, setInvoiceDetailsId] = useState<string | null>(null)
  const [invoiceDraft, setInvoiceDraft] = useState<InvoiceDraft | null>(null)
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null)
  const [saleInvoiceSelection, setSaleInvoiceSelection] = useState("")
  const [fuelSaleDraft, setFuelSaleDraft] = useState<FuelSaleDraft | null>(null)
  const [fuelSaleCustomerSearch, setFuelSaleCustomerSearch] = useState("")
  const [fuelCustomerDraft, setFuelCustomerDraft] = useState<FuelCustomerDraft | null>(null)
  const [withdrawalDraft, setWithdrawalDraft] = useState<WithdrawalDraft | null>(null)
  const [creditDraft, setCreditDraft] = useState<CreditDraft | null>(null)
  const [debtPaymentDraft, setDebtPaymentDraft] = useState<DebtPaymentDraft | null>(null)
  const [heldBalanceDraft, setHeldBalanceDraft] = useState<HeldBalanceDraft | null>(null)
  const [heldFuelUsageDraft, setHeldFuelUsageDraft] = useState<HeldFuelUsageDraft | null>(null)
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [archiveView, setArchiveView] = useState<{ name: string; url: string; revoke: boolean } | null>(null)

  useGlobalLoading(loadedKey !== storageKey && !error, "جاري تحميل بيانات المحروقات...")
  useGlobalLoading(busy, "جاري معالجة بيانات المحروقات...")

  useEffect(() => {
    let active = true
    setLoadedKey(null)
    setData(EMPTY_DATA)
    dataRef.current = EMPTY_DATA
    setError("")
    const load = async () => {
      try {
        const stored = centralStorageEnabled
          ? await centralStorageGet<FuelData>(storageKey) ?? EMPTY_DATA
          : JSON.parse(localStorage.getItem(storageKey) ?? "null") as FuelData | null ?? EMPTY_DATA
        if (!Array.isArray(stored.invoices) || !Array.isArray(stored.withdrawals)
          || (stored.creditReceipts !== undefined && !Array.isArray(stored.creditReceipts))
          || (stored.debtPayments !== undefined && !Array.isArray(stored.debtPayments))
          || (stored.heldFuelBalances !== undefined && !Array.isArray(stored.heldFuelBalances))
          || (stored.customers !== undefined && !Array.isArray(stored.customers))
          || (stored.sales !== undefined && !Array.isArray(stored.sales))) {
          throw new Error("بيانات منصة المحروقات المحفوظة غير صالحة.")
        }
        if (active) {
          const migrated: FuelData = { ...stored, creditReceipts: stored.creditReceipts ?? [], debtPayments: stored.debtPayments ?? [], heldFuelBalances: stored.heldFuelBalances ?? [], customers: stored.customers ?? [], sales: stored.sales ?? [] }
          dataRef.current = migrated
          setData(migrated)
          setLoadedKey(storageKey)
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? `تعذر تحميل بيانات المحروقات: ${cause.message}` : "تعذر تحميل بيانات المحروقات.")
      }
    }
    void load()
    return () => { active = false }
  }, [storageKey])

  useEffect(() => {
    if (loadedKey !== storageKey) return
    const pendingKey = `fuel_invoice_to_open:${normalizedUsername}`
    const invoiceId = sessionStorage.getItem(pendingKey)
    if (!invoiceId || !data.invoices.some(invoice => invoice.id === invoiceId)) return
    sessionStorage.removeItem(pendingKey)
    setTab("invoices")
    setInvoiceDetailsId(invoiceId)
  }, [data.invoices, loadedKey, normalizedUsername, storageKey])

  useEffect(() => {
    let active = true
    setSupplierDirectory(null)
    setSupplierDirectoryError("")
    void loadAccountingDirectory(username).then(directory => {
      if (active) setSupplierDirectory(directory)
    }).catch(cause => {
      if (active) setSupplierDirectoryError(cause instanceof Error ? cause.message : "تعذر تحميل دليل الموردين.")
    })
    return () => { active = false }
  }, [username])

  useEffect(() => () => {
    if (archiveView?.revoke) URL.revokeObjectURL(archiveView.url)
  }, [archiveView])

  useEffect(() => {
    if (!recordJump || tab !== recordJump.tab) return
    const frame = requestAnimationFrame(() => {
      document.getElementById(recordJump.elementId)?.scrollIntoView({ behavior: "smooth", block: "center" })
      setRecordJump(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [recordJump, tab, data])

  const openFuelRecord = (recordTab: Tab, elementId: string) => {
    setSummaryDialog(null)
    setSearch("")
    setRecordJump({ tab: recordTab, elementId })
    setTab(recordTab)
  }

  const invoicesById = useMemo(() => new Map(data.invoices.map(invoice => [invoice.id, invoice])), [data.invoices])
  const creditReceipts = data.creditReceipts ?? []
  const debtPayments = data.debtPayments ?? []
  const heldFuelBalances = data.heldFuelBalances ?? []
  const suppliers = supplierDirectory?.data.suppliers ?? []
  const supplierForInvoice = (invoice: FuelInvoice) =>
    suppliers.find(supplier => supplier.id === invoice.supplierId)
      ?? suppliers.find(supplier => normalizeSupplierName(supplier.name) === normalizeSupplierName(invoice.supplier))
  const openSupplierAccount = (name: string, supplierId?: string) => {
    const supplier = suppliers.find(item => item.id === supplierId)
      ?? suppliers.find(item => normalizeSupplierName(item.name) === normalizeSupplierName(name))
    setSupplierAccount({ supplierId: supplier?.id, name: supplier?.name ?? name })
  }
  const creditReceiptsById = useMemo(() => new Map(creditReceipts.map(receipt => [receipt.id, receipt])), [creditReceipts])
  const heldFuelBalancesById = useMemo(() => new Map(heldFuelBalances.map(balance => [balance.id, balance])), [heldFuelBalances])
  const heldBalancePerson = (balance: FuelHeldBalance) =>
    balance.heldAt ?? creditReceiptsById.get(balance.receiptId ?? "")?.supplier ?? "غير محدد"
  const availableReceivableForWithdrawal = (withdrawal: FuelWithdrawal, exceptInvoiceId?: string) => {
    const allocated = dataRef.current.invoices
      .filter(invoice => invoice.id !== exceptInvoiceId)
      .flatMap(invoice => invoice.receivableSettlementAllocations ?? [])
      .filter(allocation => allocation.withdrawalId === withdrawal.id)
      .reduce((sum, allocation) => sum + Math.round(allocation.amount * 100), 0)
    return Math.max(0, Math.round((withdrawal.newReceivableAmount ?? 0) * 100) - allocated)
  }
  const availableReceivableForSupplier = (supplier: string, exceptInvoiceId?: string) => {
    const normalizedSupplier = normalizeSupplierName(supplier)
    return dataRef.current.withdrawals
      .filter(withdrawal => {
        const balance = heldFuelBalancesById.get(withdrawal.heldFuelBalanceId ?? "")
        const receipt = balance?.receiptId ? creditReceiptsById.get(balance.receiptId) : undefined
        return Boolean(withdrawal.heldFuelBalanceId
          && receipt
          && normalizeSupplierName(receipt.supplier) === normalizedSupplier)
      })
      .reduce((sum, withdrawal) => sum + availableReceivableForWithdrawal(withdrawal, exceptInvoiceId), 0) / 100
  }
  const availableStockSources = useMemo<FuelStockSource[]>(() => [
    ...data.invoices.map(invoice => ({
      value: `invoice:${invoice.id}`,
      fuelType: invoice.fuelType,
      supplier: invoice.supplier,
      product: invoice.product,
      available: remainingFor(invoice, debtPaymentDraft?.id
        ? data.withdrawals.filter(item => item.debtPaymentId !== debtPaymentDraft.id)
        : data.withdrawals, heldFuelBalances),
    })),
    ...creditReceipts.filter(receipt => receipt.includeInStock).map(receipt => ({
      value: `credit:${receipt.id}`,
      fuelType: receipt.fuelType,
      supplier: receipt.supplier,
      product: receipt.product,
      available: remainingForCredit(receipt, debtPaymentDraft?.id
        ? data.withdrawals.filter(item => item.debtPaymentId !== debtPaymentDraft.id)
        : data.withdrawals),
    })),
  ].filter(source => source.available > 0), [data.invoices, data.withdrawals, creditReceipts, heldFuelBalances, debtPaymentDraft?.id])
  const filteredWithdrawals = useMemo(() => data.withdrawals.filter(withdrawal => {
    if (tab === "report" && ((dateFrom && withdrawal.date < dateFrom) || (dateTo && withdrawal.date > dateTo))) return false
    const invoice = invoicesById.get(withdrawal.invoiceId)
    const creditReceipt = creditReceiptsById.get(withdrawal.creditReceiptId ?? "")
    const query = search.trim().toLocaleLowerCase("ar")
    if (!query) return true
    return [withdrawal.withdrawnBy, withdrawal.purpose, withdrawal.beneficiary, invoice?.invoiceNumber, invoice?.supplier, invoice?.product, creditReceipt?.supplier, creditReceipt?.product]
      .some(value => value?.toLocaleLowerCase("ar").includes(query))
  }).sort((left, right) => right.date.localeCompare(left.date)),
  [data.withdrawals, dateFrom, dateTo, invoicesById, creditReceiptsById, search, tab])
  const filteredFuelSales = useMemo(() => [...(data.sales ?? [])]
    .filter(sale => {
      if ((dateFrom && sale.date < dateFrom) || (dateTo && sale.date > dateTo)) return false
      const invoice = invoicesById.get(sale.invoiceId)
      const query = search.trim().toLocaleLowerCase("ar")
      return !query || [sale.customerNumber, sale.customerName, sale.date, invoice?.invoiceNumber, invoice?.supplier, invoice?.product]
        .some(value => value?.toLocaleLowerCase("ar").includes(query))
    })
    .sort((left, right) => right.date.localeCompare(left.date)),
  [data.sales, dateFrom, dateTo, invoicesById, search])

  const unpaidByReceipt = useMemo(() => new Map(creditReceipts.map(receipt => [
    receipt.id,
    unpaidForReceipt(receipt, debtPayments, data.withdrawals),
  ])), [creditReceipts, debtPayments, data.withdrawals])

  const totals = useMemo(() => FUEL_TYPES.map(type => {
    const invoices = data.invoices.filter(invoice => invoice.fuelType === type.value)
    const invoiceIds = new Set(invoices.map(invoice => invoice.id))
    const stockCredits = creditReceipts.filter(receipt => receipt.includeInStock && receipt.fuelType === type.value)
    const outstandingDebtLiters = creditReceipts
      .filter(receipt => receipt.fuelType === type.value && receipt.unitPrice > 0)
      .reduce((sum, receipt) => sum + Math.round(((unpaidByReceipt.get(receipt.id) ?? 0) / receipt.unitPrice) * 100), 0) / 100
    const heldFuel = heldFuelBalances.filter(balance => balance.fuelType === type.value)
    const heldFuelAddedSeparately = heldFuel.filter(balance => !balance.sourceInvoiceId)
    const received = (invoices.reduce((sum, invoice) => sum + toHundredths(invoice.quantity), 0)
      + stockCredits.reduce((sum, receipt) => sum + toHundredths(receipt.quantity), 0)
      + heldFuelAddedSeparately.reduce((sum, balance) => sum + toHundredths(balance.quantity), 0)) / 100
    const withdrawn = data.withdrawals
      .filter(item => invoiceIds.has(item.invoiceId)
        || stockCredits.some(receipt => receipt.id === item.creditReceiptId)
        || heldFuel.some(balance => balance.id === item.heldFuelBalanceId))
      .reduce((sum, item) => sum + toHundredths(item.quantity), 0) / 100
    return { ...type, received, withdrawn, remaining: Math.max(0, toHundredths(received - withdrawn)) / 100, outstandingDebtLiters }
  }), [data.invoices, data.withdrawals, creditReceipts, heldFuelBalances, unpaidByReceipt])

  const totalFuelDebt = [...unpaidByReceipt.values()].reduce((sum, amount) => sum + amount, 0)
  const totalFuelReceivable = data.withdrawals.reduce((sum, item) =>
    sum + availableReceivableForWithdrawal(item), 0) / 100

  const commitData = async (next: FuelData, successMessage: string) => {
    try {
      if (centralStorageEnabled) await centralStorageSet(storageKey, next)
      else localStorage.setItem(storageKey, JSON.stringify(next))
      dataRef.current = next
      setData(next)
      setNotice(successMessage)
      setError("")
      return true
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حفظ البيانات؛ لم يتم اعتماد التعديل: ${cause.message}` : "تعذر حفظ البيانات؛ لم يتم اعتماد التعديل.")
      return false
    }
  }

  const startBusy = () => {
    if (busyRef.current || loadedKey !== storageKey) return false
    busyRef.current = true
    setBusy(true)
    setError("")
    setNotice("")
    return true
  }

  const endBusy = () => {
    busyRef.current = false
    setBusy(false)
  }

  const nextInvoiceNumber = () => {
    const year = new Date().getFullYear()
    const usedNumbers = new Set(dataRef.current.invoices.map(invoice => invoice.invoiceNumber))
    let index = dataRef.current.invoices.length + 1
    let number = `F-${year}-${String(index).padStart(4, "0")}`
    while (usedNumbers.has(number)) {
      index++
      number = `F-${year}-${String(index).padStart(4, "0")}`
    }
    return number
  }

  const openNewInvoice = () => {
    setInvoiceDraft({ ...emptyInvoiceDraft(), invoiceNumber: nextInvoiceNumber() })
    setInvoiceFile(null)
  }

  const openNewSupplier = (name = "") => {
    if (!supplierDirectory) {
      setSupplierDirectoryError("انتظر تحميل دليل الموردين قبل إضافة مورد.")
      return
    }
    const number = nextAvailableNumber(supplierDirectory.data.suppliers.map(supplier => supplier.number), "1") ?? ""
    setSupplierDraft({ number, name, phone: "" })
  }

  const submitSupplier = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!supplierDraft || !supplierDirectory || !startBusy()) return
    const number = supplierDraft.number.trim()
    const name = supplierDraft.name.trim()
    if (!/^\d+$/.test(number) || Number(number) < 1 || !name) {
      setError("أدخل رقم مورد صحيحاً واسماً للمورد.")
      endBusy()
      return
    }
    const existing = supplierDirectory.data.suppliers.find(supplier =>
      supplier.number === number || normalizeSupplierName(supplier.name) === normalizeSupplierName(name))
    if (existing) {
      setError(existing.number === number
        ? `رقم المورد ${number} مستخدم للمورد ${existing.name}.`
        : `المورد ${existing.name} مسجل مسبقاً بالرقم ${existing.number}.`)
      endBusy()
      return
    }
    const supplier: PartyAccount = {
      id: createId(),
      number,
      name,
      phone: supplierDraft.phone.trim(),
      openingBalance: 0,
      openingSide: "credit",
      createdAt: new Date().toISOString(),
    }
    const nextDirectory = {
      ...supplierDirectory.data,
      suppliers: [...supplierDirectory.data.suppliers, supplier],
    }
    try {
      await saveAccountingData(username, nextDirectory)
      setSupplierDirectory({ ...supplierDirectory, data: nextDirectory })
      setInvoiceDraft(current => current ? { ...current, supplier: supplier.name, supplierId: supplier.id } : current)
      setSupplierAccount({ supplierId: supplier.id, name: supplier.name })
      setSupplierDraft(null)
      setNotice(`تم تسجيل المورد ${supplier.number} · ${supplier.name} وربطه بالفاتورة.`)
      setError("")
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حفظ المورد: ${cause.message}` : "تعذر حفظ المورد.")
    } finally {
      endBusy()
    }
  }

  const openNewHeldBalance = () => {
    const sourceInvoice = data.invoices.find(invoice => invoice.fuelType === "diesel"
      && remainingFor(invoice, data.withdrawals, heldFuelBalances) > 0)
    setHeldBalanceDraft({
      receiptId: "",
      sourceInvoiceId: sourceInvoice?.id,
      heldAt: "",
      date: new Date().toISOString().slice(0, 10),
      fuelType: sourceInvoice?.fuelType ?? "diesel",
      product: sourceInvoice?.product ?? "سولار",
      quantity: sourceInvoice ? remainingFor(sourceInvoice, data.withdrawals, heldFuelBalances) : 0,
      unitPrice: sourceInvoice?.unitPrice ?? 0,
      notes: "",
    })
  }

  const submitCreditReceipt = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!creditDraft || !startBusy()) return
    const quantity = Number(creditDraft.quantity)
    const unitPrice = Number(creditDraft.unitPrice)
    if (!creditDraft.supplier.trim() || !creditDraft.product.trim() || !creditDraft.date
      || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0
      || Math.abs(quantity * 100 - toHundredths(quantity)) > 0.000001) {
      setError("أكمل اسم الشخص والصنف والتاريخ، وأدخل كمية موجبة حتى منزلتين وسعراً موجباً.")
      endBusy()
      return
    }
    const original = creditDraft.id
      ? (dataRef.current.creditReceipts ?? []).find(item => item.id === creditDraft.id)
      : undefined
    const withdrawnQuantity = original
      ? (dataRef.current.withdrawals ?? [])
        .filter(item => item.creditReceiptId === original.id && !item.heldFuelBalanceId)
        .reduce((sum, item) => sum + toHundredths(item.quantity), 0)
      : 0
    const paidAmount = original
      ? (dataRef.current.debtPayments ?? [])
        .filter(payment => payment.receiptId === original.id)
        .reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) / 100
        + (dataRef.current.withdrawals ?? [])
          .filter(item => item.creditReceiptId === original.id)
          .reduce((sum, item) => sum + Math.round((item.settledDebtAmount ?? 0) * 100), 0) / 100
      : 0
    const nextAmount = Math.round(quantity * unitPrice * 100) / 100
    const nextQuantity = toHundredths(quantity)
    const hasInvoiceOffset = original && (dataRef.current.debtPayments ?? [])
      .some(payment => payment.receiptId === original.id && payment.method === "invoice")
    const hasHeldBalance = original && (dataRef.current.heldFuelBalances ?? [])
      .some(balance => balance.receiptId === original.id)
    if (original && (nextQuantity < withdrawnQuantity
      || Math.round(nextAmount * 100) < Math.round(paidAmount * 100)
      || (withdrawnQuantity > 0 && (!creditDraft.includeInStock || creditDraft.fuelType !== original.fuelType))
      || ((hasInvoiceOffset || hasHeldBalance) && normalizeSupplierName(creditDraft.supplier) !== normalizeSupplierName(original.supplier)))) {
      setError("لا يمكن تعديل الدين إلى كمية أقل من المسحوب منه أو قيمة أقل من تسديداته. كما لا يمكن تغيير نوعه أو إخراجه من المخزون بعد الصرف، أو تغيير اسم المورّد المرتبط بمقاصة أو رصيد سولار محفوظ عنده.")
      endBusy()
      return
    }
    const receipt: FuelCreditReceipt = {
      ...creditDraft,
      id: original?.id ?? createId(),
      supplier: creditDraft.supplier.trim(),
      product: creditDraft.product.trim(),
      quantity: nextQuantity / 100,
      unitPrice: Math.round(unitPrice * 100) / 100,
      notes: creditDraft.notes.trim(),
    }
    const next: FuelData = {
      ...dataRef.current,
      creditReceipts: original
        ? (dataRef.current.creditReceipts ?? []).map(item => item.id === original.id ? receipt : item)
        : [receipt, ...(dataRef.current.creditReceipts ?? [])],
    }
    try {
      if (await commitData(next, original
        ? `تم تحديث الدين. قيمته الحالية ${formatMoney(creditAmount(receipt))}.`
        : `تم تسجيل الدين بمبلغ ${formatMoney(creditAmount(receipt))}.`)) setCreditDraft(null)
    } finally {
      endBusy()
    }
  }

  const submitHeldBalance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!heldBalanceDraft || !startBusy()) return
    const receipt = heldBalanceDraft.receiptId
      ? (dataRef.current.creditReceipts ?? []).find(item => item.id === heldBalanceDraft.receiptId)
      : undefined
    const quantity = Number(heldBalanceDraft.quantity)
    const unitPrice = Number(heldBalanceDraft.unitPrice)
    if ((heldBalanceDraft.receiptId && !receipt) || !(heldBalanceDraft.heldAt ?? "").trim() || !heldBalanceDraft.date || !heldBalanceDraft.product.trim()
      || !Number.isFinite(quantity) || quantity <= 0
      || Math.abs(quantity * 100 - toHundredths(quantity)) > 0.000001
      || !Number.isFinite(unitPrice) || unitPrice <= 0) {
      setError("أدخل مكان حفظ السولار والكمية والسعر والتاريخ بشكل صحيح، واختر ديناً صالحاً إذا ربطت الرصيد بدين.")
      endBusy()
      return
    }
    const original = heldBalanceDraft.id
      ? (dataRef.current.heldFuelBalances ?? []).find(item => item.id === heldBalanceDraft.id)
      : undefined
    const linkedUsages = original
      ? dataRef.current.withdrawals.filter(item => item.heldFuelBalanceId === original.id)
      : []
    const usedQuantity = linkedUsages.reduce((sum, item) => sum + toHundredths(item.quantity), 0)
    if (original && (toHundredths(quantity) < usedQuantity
      || (linkedUsages.length > 0 && (heldBalanceDraft.receiptId !== original.receiptId
        || heldBalanceDraft.fuelType !== original.fuelType
        || heldBalanceDraft.sourceInvoiceId !== original.sourceInvoiceId
        || Math.round(unitPrice * 100) !== Math.round(original.unitPrice * 100))))) {
      setError(linkedUsages.length > 0
        ? `لا يمكن أن تقل الكمية عن المستهلك (${formatQuantity(usedQuantity / 100)} لتر)، أو تغيير الدين أو نوع المحروق أو سعر اللتر بعد تسجيل استهلاك.`
        : "لا يمكن أن تقل الكمية عن المستهلك.")
      endBusy()
      return
    }
    const sourceInvoice = heldBalanceDraft.sourceInvoiceId
      ? dataRef.current.invoices.find(invoice => invoice.id === heldBalanceDraft.sourceInvoiceId)
      : undefined
    const sourceAvailable = sourceInvoice
      ? remainingFor(
        sourceInvoice,
        dataRef.current.withdrawals,
        (dataRef.current.heldFuelBalances ?? []).filter(item => item.id !== original?.id),
      )
      : 0
    if ((!original && !sourceInvoice) || (heldBalanceDraft.sourceInvoiceId && (!sourceInvoice
      || sourceInvoice.fuelType !== heldBalanceDraft.fuelType
      || toHundredths(quantity) > toHundredths(sourceAvailable)))) {
      setError(!sourceInvoice
        ? "اختر فاتورة الوارد التي أُخذت منها كمية الأمانة."
        : sourceInvoice
        ? `كمية الفاتورة المتاحة لهذا الرصيد ${formatQuantity(sourceAvailable)} لتر فقط، أو أن نوع المحروق لا يطابق الفاتورة.`
        : "الفاتورة المختارة غير موجودة. اختر فاتورة وارد أخرى.")
      endBusy()
      return
    }
    const balance: FuelHeldBalance = {
      ...heldBalanceDraft,
      id: original?.id ?? createId(),
      heldAt: (heldBalanceDraft.heldAt ?? "").trim(),
      product: heldBalanceDraft.product.trim(),
      quantity: toHundredths(quantity) / 100,
      unitPrice: Math.round(unitPrice * 100) / 100,
      notes: heldBalanceDraft.notes.trim(),
    }
    const next: FuelData = {
      ...dataRef.current,
      heldFuelBalances: original
        ? (dataRef.current.heldFuelBalances ?? []).map(item => item.id === original.id ? balance : item)
        : [balance, ...(dataRef.current.heldFuelBalances ?? [])],
    }
    try {
      if (await commitData(next, original
        ? `تم تعديل رصيد السولار المحفوظ عند ${balance.heldAt}.`
          : `تم تسجيل ${formatQuantity(balance.quantity)} لتر كرصيد أمانة عند ${balance.heldAt}${receipt ? ` مرتبط بدين ${receipt.supplier}` : ""}.`)) {
        setHeldBalanceDraft(null)
      }
    } finally {
      endBusy()
    }
  }

  const removeHeldBalance = async (balance: FuelHeldBalance) => {
    const linkedUsages = dataRef.current.withdrawals.filter(item => item.heldFuelBalanceId === balance.id)
    if (linkedUsages.some(usage => (dataRef.current.invoices ?? []).some(invoice =>
      (invoice.receivableSettlementAllocations ?? []).some(allocation => allocation.withdrawalId === usage.id)))) {
      setError("لا يمكن حذف هذا الرصيد قبل إلغاء مقاصة مستحقات السولار المرتبطة به من الفاتورة.")
      return
    }
    const confirmation = linkedUsages.length > 0
      ? `هذا الرصيد مرتبط بـ ${linkedUsages.length} حركة استهلاك. حذفه سيحذف حركات الاستهلاك المرتبطة ويعيد احتساب الدين والمبلغ المستحق لك. هل تريد المتابعة؟`
      : "هل تريد حذف رصيد السولار المحفوظ؟"
    if (!window.confirm(confirmation)) return
    if (!startBusy()) return
    try {
      const next: FuelData = {
        ...dataRef.current,
        heldFuelBalances: (dataRef.current.heldFuelBalances ?? []).filter(item => item.id !== balance.id),
        withdrawals: dataRef.current.withdrawals.filter(item => item.heldFuelBalanceId !== balance.id),
      }
      await commitData(next, linkedUsages.length > 0
        ? "تم حذف الرصيد وحركات استهلاكه، وأُعيد احتساب الدين والمبلغ المستحق لك."
        : "تم حذف رصيد السولار المحفوظ.")
    } finally {
      endBusy()
    }
  }

  const submitHeldFuelUsage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!heldFuelUsageDraft || !startBusy()) return
    const currentData = dataRef.current
    const original = heldFuelUsageDraft.id
      ? currentData.withdrawals.find(item => item.id === heldFuelUsageDraft.id && item.heldFuelBalanceId)
      : undefined
    if (heldFuelUsageDraft.id && !original) {
      setError("تعذر العثور على حركة الاستهلاك المطلوب تعديلها.")
      endBusy()
      return
    }
    if (original && currentData.invoices.some(invoice =>
      (invoice.receivableSettlementAllocations ?? []).some(allocation => allocation.withdrawalId === original.id))) {
      setError("لا يمكن تعديل حركة استهلاك تمت مقاصتها من فاتورة. ألغِ المقاصة من الفاتورة أولاً.")
      endBusy()
      return
    }
    const balance = (currentData.heldFuelBalances ?? []).find(item => item.id === heldFuelUsageDraft.balanceId)
    const otherWithdrawals = currentData.withdrawals.filter(item => item.id !== original?.id)
    const receipt = balance?.receiptId
      ? (currentData.creditReceipts ?? []).find(item => item.id === balance.receiptId)
      : undefined
    const quantity = Number(heldFuelUsageDraft.quantity)
    const available = balance ? heldBalanceRemaining(balance, otherWithdrawals) : 0
    if (!balance || (balance.receiptId && !receipt) || !heldFuelUsageDraft.date || !Number.isFinite(quantity) || quantity <= 0
      || Math.abs(quantity * 100 - toHundredths(quantity)) > 0.000001
      || toHundredths(quantity) > toHundredths(available)) {
      setError(`أدخل كمية استهلاك صحيحة لا تتجاوز المتبقي عنده (${formatQuantity(available)} لتر).`)
      endBusy()
      return
    }
    const consumedValue = Math.round(quantity * balance.unitPrice * 100) / 100
    const debtOutstanding = receipt
      ? unpaidForReceipt(receipt, currentData.debtPayments ?? [], otherWithdrawals)
      : 0
    const settledDebtAmount = receipt ? Math.min(consumedValue, debtOutstanding) : 0
    const newReceivableAmount = receipt ? Math.round((consumedValue - settledDebtAmount) * 100) / 100 : 0
    const usage: FuelWithdrawal = {
      id: original?.id ?? createId(),
      invoiceId: "",
      creditReceiptId: receipt?.id,
      heldFuelBalanceId: balance.id,
      settledDebtAmount: Math.round(settledDebtAmount * 100) / 100,
      newReceivableAmount,
      date: heldFuelUsageDraft.date,
      quantity: toHundredths(quantity) / 100,
      withdrawnBy: username,
      purpose: "استهلاك من رصيد السولار عند الشخص",
      beneficiary: "الماتور",
      notes: heldFuelUsageDraft.notes.trim(),
    }
    const next: FuelData = {
      ...currentData,
      withdrawals: original
        ? currentData.withdrawals.map(item => item.id === original.id ? usage : item)
        : [usage, ...currentData.withdrawals],
    }
    try {
      const description = original
        ? `تم تعديل استهلاك الرصيد المحفوظ عند ${heldBalancePerson(balance)}، وأُعيد احتساب الرصيد وتسوية الدين.`
        : !receipt
        ? `تم تسجيل استهلاك ${formatQuantity(quantity)} لتر من أمانة ${balance.heldAt}، وبقي في الأمانة ${formatQuantity(available - quantity)} لتر.`
        : newReceivableAmount > 0
        ? `تم تسجيل استهلاك ${formatQuantity(quantity)} لتر: سداد ${formatMoney(settledDebtAmount)} شيكل، ودين جديد لك ${formatMoney(newReceivableAmount)} شيكل.`
        : `تم تسجيل استهلاك ${formatQuantity(quantity)} لتر وخصم ${formatMoney(settledDebtAmount)} شيكل من الدين.`
      if (await commitData(next, description)) setHeldFuelUsageDraft(null)
    } finally {
      endBusy()
    }
  }

  const submitDebtPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!debtPaymentDraft || !startBusy()) return
    const currentData = dataRef.current
    const editingPayment = debtPaymentDraft.id
      ? (currentData.debtPayments ?? []).find(item => item.id === debtPaymentDraft.id)
      : undefined
    const existingWithdrawal = editingPayment
      ? currentData.withdrawals.find(item => item.debtPaymentId === editingPayment.id)
      : undefined
    const receipt = (currentData.creditReceipts ?? []).find(item => item.id === debtPaymentDraft.receiptId)
    const fuelQuantity = Number(debtPaymentDraft.quantity)
    const unitPrice = Number(debtPaymentDraft.unitPrice)
    const amount = debtPaymentDraft.method === "fuel"
      ? Math.round(fuelQuantity * unitPrice * 100) / 100
      : Number(debtPaymentDraft.amount)
    const otherPayments = (currentData.debtPayments ?? []).filter(payment => payment.id !== editingPayment?.id)
    const otherWithdrawals = currentData.withdrawals.filter(item => item.debtPaymentId !== editingPayment?.id)
    const outstanding = receipt
      ? unpaidForReceipt(receipt, otherPayments, otherWithdrawals)
      : 0
    let stockSource: { kind: "invoice" | "credit"; id: string; quantity: number } | undefined
    if (debtPaymentDraft.method === "fuel") {
      const [kind, id] = (debtPaymentDraft.stockSource ?? "").split(":")
      const invoice = kind === "invoice" ? currentData.invoices.find(item => item.id === id) : undefined
      const stockCredit = kind === "credit" ? (currentData.creditReceipts ?? []).find(item => item.id === id && item.includeInStock) : undefined
      const available = invoice
        ? remainingFor(invoice, otherWithdrawals, currentData.heldFuelBalances ?? [])
        : stockCredit ? remainingForCredit(stockCredit, otherWithdrawals) : 0
      if ((!invoice && !stockCredit) || !Number.isFinite(fuelQuantity) || fuelQuantity <= 0
        || Math.abs(fuelQuantity * 100 - toHundredths(fuelQuantity)) > 0.000001
        || !Number.isFinite(unitPrice) || unitPrice <= 0 || toHundredths(fuelQuantity) > toHundredths(available)) {
        setError(`اختر مصدراً صالحاً وأدخل كمية وسعرًا صحيحين. المتاح من المصدر ${formatQuantity(available)} لتر.`)
        endBusy()
        return
      }
      stockSource = { kind: invoice ? "invoice" : "credit", id, quantity: fuelQuantity }
    }
    if (editingPayment?.method === "invoice") {
      setError("تُعدّل مقاصة الفاتورة من سجل الفاتورة المرتبطة بها.")
      endBusy()
      return
    }
    if (!receipt || !debtPaymentDraft.date || !Number.isFinite(amount) || amount <= 0
      || Math.round(amount * 100) > Math.round(outstanding * 100)) {
      setError("أدخل مبلغ تسديد موجباً لا يتجاوز الرصيد المتبقي لهذا الدين.")
      endBusy()
      return
    }
    const paymentId = editingPayment?.id ?? createId()
    const payment: FuelDebtPayment = {
      ...debtPaymentDraft,
      id: paymentId,
      amount: Math.round(amount * 100) / 100,
      notes: debtPaymentDraft.notes.trim(),
    }
    const stockWithdrawal: FuelWithdrawal | undefined = stockSource ? {
      id: createId(),
      invoiceId: stockSource.kind === "invoice" ? stockSource.id : "",
      creditReceiptId: stockSource.kind === "credit" ? stockSource.id : undefined,
      debtPaymentId: paymentId,
      date: debtPaymentDraft.date,
      quantity: toHundredths(stockSource.quantity) / 100,
      withdrawnBy: username,
      purpose: "تسديد دين بالسولار",
      beneficiary: receipt.supplier,
    } : undefined
    const updatedWithdrawals = editingPayment
      ? otherWithdrawals
      : currentData.withdrawals
    const next: FuelData = {
      ...currentData,
      debtPayments: editingPayment
        ? (currentData.debtPayments ?? []).map(item => item.id === paymentId ? payment : item)
        : [payment, ...(currentData.debtPayments ?? [])],
      withdrawals: stockWithdrawal
        ? [existingWithdrawal ? { ...existingWithdrawal, ...stockWithdrawal, id: existingWithdrawal.id } : stockWithdrawal, ...updatedWithdrawals]
        : updatedWithdrawals,
    }
    try {
      const message = editingPayment
        ? debtPaymentDraft.method === "fuel"
          ? `تم تعديل تسديد السولار إلى ${formatQuantity(fuelQuantity)} لتر بقيمة ${formatMoney(amount)} وتحديث المخزون.`
          : "تم تعديل مبلغ تسديد الدين."
        : debtPaymentDraft.method === "fuel"
          ? `تم تسجيل تسديد ${formatQuantity(fuelQuantity)} لتر بقيمة ${formatMoney(amount)} وخصم الكمية من المخزون.`
          : "تم تسجيل تسديد الدين."
      if (await commitData(next, message)) setDebtPaymentDraft(null)
    } finally {
      endBusy()
    }
  }

  const editDebtPayment = (payment: FuelDebtPayment) => {
    if (payment.method === "invoice") {
      setError("تُعدّل مقاصة الفاتورة من سجل الفاتورة المرتبطة بها.")
      return
    }
    const withdrawal = dataRef.current.withdrawals.find(item => item.debtPaymentId === payment.id)
    setDebtPaymentDraft({
      ...payment,
      method: payment.method === "fuel" ? "fuel" : "cash",
      quantity: payment.quantity ?? withdrawal?.quantity ?? 0,
      unitPrice: payment.unitPrice ?? 0,
      amount: payment.amount,
      stockSource: withdrawal
        ? withdrawal.invoiceId
          ? `invoice:${withdrawal.invoiceId}`
          : withdrawal.creditReceiptId
            ? `credit:${withdrawal.creditReceiptId}`
            : ""
        : "",
    })
  }

  const submitInvoice = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!invoiceDraft || !startBusy()) return
    const quantity = Number(invoiceDraft.quantity)
    const unitPrice = Number(invoiceDraft.unitPrice)
    const linkedSupplier = suppliers.find(supplier => supplier.id === invoiceDraft.supplierId)
      ?? suppliers.find(supplier => normalizeSupplierName(supplier.name) === normalizeSupplierName(invoiceDraft.supplier))
    if (invoiceDraft.supplierId && !linkedSupplier) {
      setError("المورد المحدد لم يعد موجوداً في دليل الموردين. اختر مورداً مسجلاً أو أضف مورداً جديداً.")
      endBusy()
      return
    }
    if (!invoiceDraft.invoiceNumber.trim() || !invoiceDraft.supplier.trim() || !invoiceDraft.product.trim()
      || !invoiceDraft.paidBy.trim() || !invoiceDraft.receivedBy.trim() || !invoiceDraft.location.trim()
      || !invoiceDraft.date || !Number.isFinite(quantity) || quantity <= 0
      || !Number.isFinite(unitPrice) || unitPrice < 0 || toHundredths(quantity) <= 0
      || Math.abs(quantity * 100 - toHundredths(quantity)) > 0.000001) {
      setError("أكمل حقول الفاتورة، وأدخل كمية موجبة حتى منزلتين عشريتين وسعراً صالحاً.")
      endBusy()
      return
    }
    const original = invoiceDraft.id ? dataRef.current.invoices.find(invoice => invoice.id === invoiceDraft.id) : undefined
    if (dataRef.current.invoices.some(invoice => invoice.invoiceNumber === invoiceDraft.invoiceNumber.trim() && invoice.id !== invoiceDraft.id)) {
      setError("رقم الفاتورة مستخدم مسبقاً؛ أدخل رقماً مختلفاً.")
      endBusy()
      return
    }
    const invoiceWithdrawnQuantity = original
      ? dataRef.current.withdrawals
        .filter(item => item.invoiceId === original.id)
        .reduce((sum, item) => sum + toHundredths(item.quantity), 0)
      : 0
    const invoiceHeldQuantity = original
      ? (dataRef.current.heldFuelBalances ?? [])
        .filter(balance => balance.sourceInvoiceId === original.id)
        .reduce((sum, balance) => sum + toHundredths(balance.quantity), 0)
      : 0
    const hasHeldFuel = original && (dataRef.current.heldFuelBalances ?? [])
      .some(balance => balance.sourceInvoiceId === original.id)
    if (original && (toHundredths(quantity) < invoiceWithdrawnQuantity + invoiceHeldQuantity
      || (hasHeldFuel && (invoiceDraft.fuelType !== original.fuelType
        || normalizeSupplierName(invoiceDraft.supplier) !== normalizeSupplierName(original.supplier))))) {
      setError(hasHeldFuel
        ? `لا يمكن تقليل كمية الفاتورة عن المسحوب والمحجوز عند الشخص (${formatQuantity((invoiceWithdrawnQuantity + invoiceHeldQuantity) / 100)} لتر)، أو تغيير موردها أو نوعها ما دام رصيد محفوظ مرتبطاً بها.`
        : `لا يمكن تقليل كمية الفاتورة عن المسحوب منها (${formatQuantity(invoiceWithdrawnQuantity / 100)} لتر).`)
      endBusy()
      return
    }
    const settlementReceiptId = invoiceDraft.debtSettlementReceiptId?.trim() ?? ""
    const settlementAmount = Number(invoiceDraft.debtSettlementAmount ?? 0)
    const settlementReceipt = (dataRef.current.creditReceipts ?? []).find(receipt => receipt.id === settlementReceiptId)
    let linkedPayment: FuelDebtPayment | undefined
    if (settlementReceiptId) {
      const invoiceValue = Math.round(quantity * unitPrice * 100) / 100
      const outstanding = settlementReceipt
        ? unpaidForReceipt(settlementReceipt, dataRef.current.debtPayments ?? [], dataRef.current.withdrawals, original?.id)
        : 0
      if (!settlementReceipt
        || normalizeSupplierName(settlementReceipt.supplier) !== normalizeSupplierName(invoiceDraft.supplier)
        || !Number.isFinite(settlementAmount) || settlementAmount <= 0
        || Math.round(settlementAmount * 100) > Math.round(invoiceValue * 100)
        || Math.round(settlementAmount * 100) > Math.round(outstanding * 100)) {
        setError("لربط الفاتورة بالدين، اختر ديناً لنفس المورّد وأدخل مبلغ مقاصة لا يتجاوز قيمة الفاتورة أو الدين المتبقي.")
        endBusy()
        return
      }
      const oldLinkedPayment = original
        ? (dataRef.current.debtPayments ?? []).find(payment => payment.invoiceId === original.id)
        : undefined
      linkedPayment = {
        id: oldLinkedPayment?.id ?? createId(),
        receiptId: settlementReceipt.id,
        date: invoiceDraft.date,
        amount: Math.round(settlementAmount * 100) / 100,
        notes: `مقاصة مع فاتورة الوارد ${invoiceDraft.invoiceNumber.trim()}`,
        method: "invoice",
        invoiceId: original?.id ?? "",
      }
    }
    const receivableSettlementAmount = Number(invoiceDraft.receivableSettlementAmount ?? 0)
    const invoiceValueInCents = Math.round(quantity * unitPrice * 100)
    const availableReceivableInCents = Math.round(
      availableReceivableForSupplier(invoiceDraft.supplier, original?.id) * 100,
    )
    if (!Number.isFinite(receivableSettlementAmount)
      || receivableSettlementAmount < 0
      || Math.round(receivableSettlementAmount * 100) > Math.min(invoiceValueInCents, availableReceivableInCents)) {
      setError("أدخل مبلغ خصم صحيحاً لا يتجاوز قيمة الفاتورة أو المبلغ المستحق لك عند هذا المورّد.")
      endBusy()
      return
    }
    const receivableSettlementAllocations: FuelReceivableSettlementAllocation[] = []
    let remainingReceivableToApply = Math.round(receivableSettlementAmount * 100)
    if (remainingReceivableToApply > 0) {
      const candidates = dataRef.current.withdrawals
        .filter(withdrawal => {
          const balance = (dataRef.current.heldFuelBalances ?? []).find(item => item.id === withdrawal.heldFuelBalanceId)
          const receipt = balance?.receiptId
            ? (dataRef.current.creditReceipts ?? []).find(item => item.id === balance.receiptId)
            : undefined
          return Boolean(receipt
            && normalizeSupplierName(receipt.supplier) === normalizeSupplierName(invoiceDraft.supplier)
            && availableReceivableForWithdrawal(withdrawal, original?.id) > 0)
        })
        .sort((first, second) => first.date.localeCompare(second.date))
      for (const withdrawal of candidates) {
        if (remainingReceivableToApply <= 0) break
        const amount = Math.min(remainingReceivableToApply, availableReceivableForWithdrawal(withdrawal, original?.id))
        if (amount > 0) receivableSettlementAllocations.push({ withdrawalId: withdrawal.id, amount: amount / 100 })
        remainingReceivableToApply -= amount
      }
      if (remainingReceivableToApply > 0) {
        setError("تعذر ربط كامل المبلغ بالمستحقات المتاحة عند هذا المورّد. حدّث الفاتورة وحاول مرة أخرى.")
        endBusy()
        return
      }
    }
    let uploadedFileId: string | undefined
    let archiveDataUrl: string | undefined
    try {
      if (invoiceFile) {
        if (centralStorageEnabled) uploadedFileId = await uploadStoredFile(invoiceFile, `فاتورة-${invoiceDraft.invoiceNumber}-${invoiceFile.name}`)
        else {
          if (invoiceFile.size > 3 * 1024 * 1024) throw new Error("في التخزين المحلي، يجب ألا يتجاوز ملف الأرشيف 3 ميغابايت.")
          archiveDataUrl = await readFileAsDataUrl(invoiceFile)
        }
      }
      const savedInvoice: FuelInvoice = {
        ...invoiceDraft,
        id: invoiceDraft.id ?? createId(),
        invoiceNumber: invoiceDraft.invoiceNumber.trim(),
        supplier: invoiceDraft.supplier.trim(),
        supplierId: linkedSupplier?.id,
        product: invoiceDraft.product.trim(),
        quantity: toHundredths(quantity) / 100,
        unitPrice,
        paidBy: invoiceDraft.paidBy.trim(),
        receivedBy: invoiceDraft.receivedBy.trim(),
        location: invoiceDraft.location.trim(),
        debtSettlementReceiptId: settlementReceipt?.id,
        debtSettlementAmount: linkedPayment?.amount,
        receivableSettlementAllocations: receivableSettlementAllocations.length > 0 ? receivableSettlementAllocations : undefined,
        receivableSettlementAmount: receivableSettlementAllocations.reduce((sum, allocation) => sum + allocation.amount, 0) || undefined,
        ...(uploadedFileId ? {
          archiveFileId: uploadedFileId,
          archiveFileName: invoiceFile?.name,
          archiveMimeType: invoiceFile?.type || "application/octet-stream",
          archiveDataUrl: undefined,
        } : original ? {
          archiveFileId: original.archiveFileId,
          archiveFileName: original.archiveFileName,
          archiveMimeType: original.archiveMimeType,
          archiveDataUrl: original.archiveDataUrl,
        } : archiveDataUrl ? {
          archiveFileName: invoiceFile?.name,
          archiveMimeType: invoiceFile?.type,
          archiveDataUrl,
        } : {}),
      }
      const next: FuelData = {
        ...dataRef.current,
        invoices: original
          ? dataRef.current.invoices.map(invoice => invoice.id === original.id ? savedInvoice : invoice)
          : [savedInvoice, ...dataRef.current.invoices],
        debtPayments: [
          ...(dataRef.current.debtPayments ?? []).filter(payment => !original || payment.invoiceId !== original.id),
          ...(linkedPayment ? [{ ...linkedPayment, invoiceId: savedInvoice.id }] : []),
        ],
      }
      const settlementMessages = [
        linkedPayment ? `مقاصة ${formatMoney(linkedPayment.amount)} من الدين المستحق عليك` : "",
        receivableSettlementAllocations.length > 0
          ? `خصم ${formatMoney(receivableSettlementAllocations.reduce((sum, allocation) => sum + allocation.amount, 0))} من مستحقاتك عند المورّد`
          : "",
      ].filter(Boolean)
      const saved = await commitData(next, settlementMessages.length > 0
        ? `تم ${original ? "تحديث" : "تسجيل"} الفاتورة و${settlementMessages.join(" و")}.`
        : original ? "تم تحديث الفاتورة." : "تم تسجيل فاتورة الوارد.")
      if (!saved) {
        if (uploadedFileId) await deleteStoredFile(uploadedFileId)
        return
      }
      if (original?.archiveFileId && uploadedFileId) {
        try {
          await deleteStoredFile(original.archiveFileId)
        } catch (cause) {
          setError(`تم حفظ الفاتورة الجديدة، لكن تعذر حذف نسخة الأرشيف القديمة: ${cause instanceof Error ? cause.message : "خطأ غير معروف."}`)
        }
      }
      setInvoiceDraft(null)
      setInvoiceFile(null)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر حفظ الفاتورة: ${cause.message}` : "تعذر حفظ الفاتورة.")
    } finally {
      endBusy()
    }
  }

  const submitWithdrawal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!withdrawalDraft || !startBusy()) return
    if (withdrawalDraft.id && dataRef.current.withdrawals.find(item => item.id === withdrawalDraft.id)?.saleId) {
      setError("لا يمكن تعديل حركة بيع من سجل المسحوبات؛ استخدم بيانات البيع المرتبطة بحساب الزبون.")
      endBusy()
      return
    }
    const quantity = Number(withdrawalDraft.quantity)
    const invoice = dataRef.current.invoices.find(item => item.id === withdrawalDraft.invoiceId)
    const creditReceipt = (dataRef.current.creditReceipts ?? []).find(item => item.id === withdrawalDraft.creditReceiptId)
    if ((!invoice && !creditReceipt?.includeInStock) || !withdrawalDraft.date || !withdrawalDraft.withdrawnBy.trim()
      || !withdrawalDraft.purpose.trim() || !withdrawalDraft.beneficiary.trim()
      || !Number.isFinite(quantity) || quantity <= 0
      || Math.abs(quantity * 100 - toHundredths(quantity)) > 0.000001) {
      setError("اختر مصدراً متاحاً للمخزون، وأكمل بيانات المسحوب بكمية موجبة حتى منزلتين عشريتين.")
      endBusy()
      return
    }
    const alreadyWithdrawn = dataRef.current.withdrawals
      .filter(item => (invoice ? item.invoiceId === invoice.id : item.creditReceiptId === creditReceipt?.id) && item.id !== withdrawalDraft.id)
      .reduce((sum, item) => sum + toHundredths(item.quantity), 0)
    const available = invoice
      ? toHundredths(remainingFor(
        invoice,
        dataRef.current.withdrawals.filter(item => item.id !== withdrawalDraft.id),
        dataRef.current.heldFuelBalances ?? [],
      ))
      : toHundredths(creditReceipt?.quantity ?? 0) - alreadyWithdrawn
    if (toHundredths(quantity) > available) {
      setError(`الكمية المتاحة لهذا المصدر ${formatQuantity(Math.max(0, available) / 100)} لتر فقط. لم يتم حفظ المسحوب.`)
      endBusy()
      return
    }
    const savedWithdrawal: FuelWithdrawal = {
      ...withdrawalDraft,
      id: withdrawalDraft.id ?? createId(),
      invoiceId: invoice?.id ?? "",
      creditReceiptId: creditReceipt?.id,
      quantity: toHundredths(quantity) / 100,
      withdrawnBy: withdrawalDraft.withdrawnBy.trim(),
      purpose: withdrawalDraft.purpose.trim(),
      beneficiary: withdrawalDraft.beneficiary.trim(),
    }
    const next: FuelData = {
      ...dataRef.current,
      withdrawals: withdrawalDraft.id
        ? dataRef.current.withdrawals.map(item => item.id === withdrawalDraft.id ? savedWithdrawal : item)
        : [savedWithdrawal, ...dataRef.current.withdrawals],
    }
    try {
      if (await commitData(next, withdrawalDraft.id ? "تم تحديث المسحوب." : "تم تسجيل المسحوب وربطه بمصدر الوارد.")) setWithdrawalDraft(null)
    } finally {
      endBusy()
    }
  }

  const submitFuelSale = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!fuelSaleDraft || !startBusy()) return
    try {
      const currentData = dataRef.current
      const invoice = currentData.invoices.find(item => item.id === fuelSaleDraft.invoiceId)
      const quantity = Number(fuelSaleDraft.quantity)
      const unitPrice = Number(fuelSaleDraft.unitPrice)
      const available = invoice
        ? remainingFor(invoice, currentData.withdrawals, currentData.heldFuelBalances ?? [])
        : 0
      const customer = (currentData.customers ?? []).find(item => item.id === fuelSaleDraft.customerId)
      if (!invoice || invoice.fuelType !== "diesel" || !customer || !fuelSaleDraft.date
        || !Number.isFinite(quantity) || quantity <= 0
        || Math.abs(quantity * 100 - toHundredths(quantity)) > 0.000001
        || toHundredths(quantity) > toHundredths(available)
        || !Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new Error(`اختر فاتورة سولار وزبوناً من دليل السولار، وأدخل كمية وسعر بيع صحيحين. المتاح ${formatQuantity(available)} لتر.`)
      }

      const amount = Math.round(quantity * unitPrice * 100) / 100
      const saleId = createId()
      const withdrawalId = createId()
      const sale: FuelSale = {
        id: saleId,
        withdrawalId,
        invoiceId: invoice.id,
        customerId: customer.id,
        customerNumber: customer.number,
        customerName: customer.name,
        date: fuelSaleDraft.date,
        quantity: toHundredths(quantity) / 100,
        unitPrice: Math.round(unitPrice * 100) / 100,
        amount,
      }
      const withdrawal: FuelWithdrawal = {
        id: withdrawalId,
        saleId,
        invoiceId: invoice.id,
        date: fuelSaleDraft.date,
        quantity: sale.quantity,
        withdrawnBy: username,
        purpose: "بيع سولار",
        beneficiary: `${customer.name} · ${customer.number}`,
        notes: `سعر اللتر ${formatMoney(sale.unitPrice)} شيكل · إجمالي البيع ${formatMoney(amount)} شيكل · رقم البيع ${saleId.slice(0, 8).toUpperCase()}`,
      }
      const nextFuelData: FuelData = {
        ...currentData,
        withdrawals: [withdrawal, ...currentData.withdrawals],
        sales: [sale, ...(currentData.sales ?? [])],
      }
      const fuelSaved = await commitData(nextFuelData, `تم بيع ${formatQuantity(quantity)} لتر إلى ${customer.name} بقيمة ${formatMoney(amount)} شيكل، وسُجل المبلغ على حسابه.`)
      if (fuelSaved) {
        setFuelSaleDraft(null)
        setSaleInvoiceSelection("")
      }
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر تسجيل بيع السولار: ${cause.message}` : "تعذر تسجيل بيع السولار.")
    } finally {
      endBusy()
    }
  }

  const removeCreditReceipt = async (receipt: FuelCreditReceipt) => {
    if ((dataRef.current.withdrawals ?? []).some(item => item.creditReceiptId === receipt.id)
      || (dataRef.current.debtPayments ?? []).some(item => item.receiptId === receipt.id)
      || (dataRef.current.heldFuelBalances ?? []).some(item => item.receiptId === receipt.id)) {
      setError("لا يمكن حذف هذا الدين لوجود مسحوبات أو تسديدات أو رصيد سولار محفوظ مرتبط به.")
      return
    }
    if (!window.confirm(`هل تريد حذف الدين المسجل باسم ${receipt.supplier}؟`)) return
    if (!startBusy()) return
    try {
      const next: FuelData = {
        ...dataRef.current,
        creditReceipts: (dataRef.current.creditReceipts ?? []).filter(item => item.id !== receipt.id),
      }
      await commitData(next, "تم حذف سجل الدين.")
    } finally {
      endBusy()
    }
  }

  const removeDebtPayment = async (payment: FuelDebtPayment) => {
    const confirmation = payment.method === "invoice"
      ? "هل تريد إلغاء مقاصة الفاتورة؟ ستبقى الفاتورة مسجلة ويعود المبلغ إلى رصيد الدين."
      : payment.method === "fuel"
      ? "هل تريد حذف تسديد السولار؟ سيعود مبلغ التسديد إلى الدين وتعود الكمية إلى المخزون."
      : "هل تريد حذف سجل التسديد؟ سيعود المبلغ إلى رصيد الدين المتبقي."
    if (!window.confirm(confirmation)) return
    if (!startBusy()) return
    try {
      const next: FuelData = {
        ...dataRef.current,
        debtPayments: (dataRef.current.debtPayments ?? []).filter(item => item.id !== payment.id),
        withdrawals: dataRef.current.withdrawals.filter(item => item.debtPaymentId !== payment.id),
        invoices: payment.invoiceId
          ? dataRef.current.invoices.map(invoice => invoice.id === payment.invoiceId
            ? { ...invoice, debtSettlementReceiptId: undefined, debtSettlementAmount: undefined }
            : invoice)
          : dataRef.current.invoices,
      }
      await commitData(next, payment.method === "fuel"
        ? "تم حذف تسديد السولار وإعادة الكمية إلى المخزون والدين إلى رصيده."
        : payment.method === "invoice"
          ? "تم إلغاء مقاصة الفاتورة، وعاد المبلغ إلى الدين المتبقي."
          : "تم حذف التسديد وإعادة المبلغ إلى الدين المتبقي.")
    } finally {
      endBusy()
    }
  }

  const removeInvoice = async (invoice: FuelInvoice) => {
    if ((dataRef.current.heldFuelBalances ?? []).some(balance => balance.sourceInvoiceId === invoice.id)) {
      setError("لا يمكن حذف الفاتورة لوجود رصيد سولار محفوظ مرتبط بها. احذف رصيد السولار المحفوظ أولاً.")
      return
    }
    if (dataRef.current.withdrawals.some(item => item.invoiceId === invoice.id)) {
      setError("لا يمكن حذف فاتورة عليها مسحوبات. احذف المسحوبات المرتبطة بها أولاً.")
      return
    }
    if (!window.confirm(`هل تريد حذف فاتورة ${invoice.invoiceNumber}؟`)) return
    if (!startBusy()) return
    try {
      const next: FuelData = {
        ...dataRef.current,
        invoices: dataRef.current.invoices.filter(item => item.id !== invoice.id),
        debtPayments: (dataRef.current.debtPayments ?? []).filter(item => item.invoiceId !== invoice.id),
      }
      if (await commitData(next, invoice.debtSettlementAmount
        ? "تم حذف الفاتورة وإلغاء مقاصتها وإعادة المبلغ إلى الدين."
        : "تم حذف الفاتورة.")) {
        if (invoice.archiveFileId) {
          try {
            await deleteStoredFile(invoice.archiveFileId)
          } catch (cause) {
            setError(`حُذفت الفاتورة، لكن تعذر حذف ملف الأرشيف: ${cause instanceof Error ? cause.message : "خطأ غير معروف."}`)
          }
        }
      }
    } finally {
      endBusy()
    }
  }

  const removeWithdrawal = async (withdrawal: FuelWithdrawal) => {
    if (withdrawal.saleId) {
      setError("لا يمكن حذف بيع مرتبط برصيد الزبون من سجل المسحوبات.")
      return
    }
    if (withdrawal.debtPaymentId) {
      setError("هذا الصرف مرتبط بتسديد دين. احذف التسديد من سجل التسديدات لإعادة المبلغ والمخزون معاً.")
      return
    }
    if ((dataRef.current.invoices ?? []).some(invoice =>
      (invoice.receivableSettlementAllocations ?? []).some(allocation => allocation.withdrawalId === withdrawal.id))) {
      setError("لا يمكن حذف حركة السولار قبل إلغاء مقاصتها من الفاتورة المرتبطة.")
      return
    }
    const confirmation = withdrawal.heldFuelBalanceId
      ? "هل تريد حذف استهلاك الرصيد المحفوظ؟ ستعود الكمية إلى الرصيد ويُعاد احتساب تسوية الدين والمبلغ المستحق لك."
      : "هل تريد حذف سجل المسحوب؟ ستعود كميته إلى رصيد الفاتورة."
    if (!window.confirm(confirmation)) return
    if (!startBusy()) return
    try {
      const next = { ...dataRef.current, withdrawals: dataRef.current.withdrawals.filter(item => item.id !== withdrawal.id) }
      await commitData(next, withdrawal.heldFuelBalanceId
        ? "تم حذف استهلاك الرصيد المحفوظ، وعادت الكمية وأُعيد احتساب تسوية الدين والمبلغ المستحق لك."
        : withdrawal.creditReceiptId
          ? "تم حذف المسحوب وإعادة كميته إلى رصيد الدين المخزني."
          : "تم حذف المسحوب وإعادة كميته إلى رصيد الفاتورة.")
    } finally {
      endBusy()
    }
  }

  const openArchive = async (invoice: FuelInvoice) => {
    if (invoice.archiveDataUrl) {
      setArchiveView({ name: invoice.archiveFileName ?? invoice.invoiceNumber, url: invoice.archiveDataUrl, revoke: false })
      return
    }
    if (!invoice.archiveFileId || !invoice.archiveFileName) {
      setError("لا توجد صورة أو وثيقة مؤرشفة لهذه الفاتورة.")
      return
    }
    try {
      const file = await fetchStoredFile(invoice.archiveFileId, invoice.archiveFileName, invoice.archiveMimeType ?? "application/octet-stream")
      const url = URL.createObjectURL(file)
      setArchiveView({ name: invoice.archiveFileName, url, revoke: true })
      setError("")
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر فتح الفاتورة المؤرشفة: ${cause.message}` : "تعذر فتح الفاتورة المؤرشفة.")
    }
  }

  const openWithdrawal = (source = "") => {
    const draft = emptyWithdrawalDraft(source.startsWith("invoice:") ? source.slice("invoice:".length) : "")
    if (source.startsWith("credit:")) draft.creditReceiptId = source.slice("credit:".length)
    setWithdrawalDraft(draft)
    setTab("withdrawals")
  }

  const openFuelSale = (invoice: FuelInvoice) => {
    if (invoice.fuelType !== "diesel") return
    setFuelSaleCustomerSearch("")
    setFuelSaleDraft({
      invoiceId: invoice.id,
      customerId: "",
      date: new Date().toISOString().slice(0, 10),
      quantity: 0,
      unitPrice: invoice.unitPrice,
    })
  }

  const openNewFuelCustomer = () => {
    setFuelCustomerDraft({
      number: nextAvailableNumber((dataRef.current.customers ?? []).map(customer => customer.number), "1") ?? "",
      name: "",
      phone: "",
    })
  }

  const submitFuelCustomer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!fuelCustomerDraft || !startBusy()) return
    const number = fuelCustomerDraft.number.trim()
    const name = fuelCustomerDraft.name.trim()
    const currentCustomers = dataRef.current.customers ?? []
    if (!/^\d+$/.test(number) || Number(number) < 1 || !name) {
      setError("أدخل رقم زبون صحيحاً واسماً للزبون.")
      endBusy()
      return
    }
    if (currentCustomers.some(customer => customer.number === number)) {
      setError(`رقم الزبون ${number} مسجل مسبقاً في دليل السولار.`)
      endBusy()
      return
    }
    const customer: FuelCustomer = {
      id: createId(),
      number,
      name,
      phone: fuelCustomerDraft.phone.trim(),
      openingBalance: 0,
      openingSide: "debit",
      createdAt: new Date().toISOString(),
    }
    try {
      if (await commitData({ ...dataRef.current, customers: [customer, ...currentCustomers] }, `تمت إضافة الزبون ${customer.number} · ${customer.name} إلى حسابات السولار المستقلة.`)) {
        setFuelCustomerDraft(null)
        setFuelSaleDraft(current => current ? { ...current, customerId: customer.id } : current)
        setFuelSaleCustomerSearch(`${customer.number} · ${customer.name}`)
      }
    } finally {
      endBusy()
    }
  }

  const copyFuelCustomers = async () => {
    if (!supplierDirectory) {
      setError("انتظر تحميل دليل الزبائن الحالي قبل نسخه.")
      return
    }
    if (!startBusy()) return
    try {
      const currentCustomers = dataRef.current.customers ?? []
      const knownNumbers = new Set(currentCustomers.map(customer => customer.number))
      const copiedCustomers: FuelCustomer[] = supplierDirectory.customers
        .filter(customer => !knownNumbers.has(customer.number))
        .map(customer => ({
          id: customer.id,
          number: customer.number,
          name: customer.name,
          phone: customer.phone,
          openingBalance: customer.openingBalance,
          openingSide: customer.openingSide,
          createdAt: customer.createdAt,
        }))
      if (!copiedCustomers.length) {
        setNotice("كل الزبائن الموجودين في الدليل الحالي منسوخون مسبقاً إلى حسابات السولار.")
        return
      }
      if (await commitData({ ...dataRef.current, customers: [...copiedCustomers, ...currentCustomers] }, `تم نسخ ${copiedCustomers.length.toLocaleString("ar")} زبوناً إلى دليل السولار المستقل. لن تتزامن النسخة مع الدليل الأصلي.`)) {
        const firstCopied = copiedCustomers[0]
        setFuelSaleDraft(current => current && !current.customerId ? { ...current, customerId: firstCopied.id } : current)
        setFuelSaleCustomerSearch(current => current || `${firstCopied.number} · ${firstCopied.name}`)
      }
    } finally {
      endBusy()
    }
  }

  const exportReport = () => window.print()

  if (loadedKey !== storageKey) {
    return <main dir="rtl" className="min-h-full bg-[#f4f7fb] p-8 text-center text-sm text-slate-600">{error || "جارٍ تحميل بيانات المحروقات..."}</main>
  }

  const visibleInvoices = data.invoices.filter(invoice => {
    const query = search.trim().toLocaleLowerCase("ar")
    return !query || [invoice.invoiceNumber, invoice.supplier, invoice.product, invoice.location, invoice.receivedBy]
      .some(value => value.toLocaleLowerCase("ar").includes(query))
  })
  const visibleReportInvoices = data.invoices.filter(invoice => {
    const query = search.trim().toLocaleLowerCase("ar")
    return !query
      || [invoice.invoiceNumber, invoice.supplier, invoice.product, invoice.location, invoice.receivedBy]
        .some(value => value.toLocaleLowerCase("ar").includes(query))
      || filteredWithdrawals.some(item => item.invoiceId === invoice.id)
  })
  const visibleCreditReceipts = creditReceipts.filter(receipt => {
    const query = search.trim().toLocaleLowerCase("ar")
    return !query || [receipt.supplier, receipt.product, receipt.notes]
      .some(value => value.toLocaleLowerCase("ar").includes(query))
  })
  const visibleReportCreditReceipts = creditReceipts.filter(receipt => receipt.includeInStock
    && (!search.trim() || [receipt.supplier, receipt.product, receipt.notes]
      .some(value => value.toLocaleLowerCase("ar").includes(search.trim().toLocaleLowerCase("ar")))
      || filteredWithdrawals.some(item => item.creditReceiptId === receipt.id && !item.heldFuelBalanceId)))
  const visibleDebtPayments = debtPayments.filter(payment => {
    const receipt = creditReceiptsById.get(payment.receiptId)
    const invoice = data.invoices.find(item => item.id === payment.invoiceId)
    const query = search.trim().toLocaleLowerCase("ar")
    return !query || [receipt?.supplier, payment.date, payment.notes, invoice?.invoiceNumber]
      .some(value => value?.toLocaleLowerCase("ar").includes(query))
  })
  const invoiceSettlementOptions = invoiceDraft
    ? creditReceipts.filter(receipt => normalizeSupplierName(receipt.supplier) === normalizeSupplierName(invoiceDraft.supplier)
      && unpaidForReceipt(receipt, debtPayments, data.withdrawals, invoiceDraft.id) > 0)
    : []
  const selectedSettlementReceipt = invoiceSettlementOptions.find(item => item.id === invoiceDraft?.debtSettlementReceiptId)
  const invoiceSettlementMaximum = selectedSettlementReceipt && invoiceDraft
    ? Math.min(
      unpaidForReceipt(selectedSettlementReceipt, debtPayments, data.withdrawals, invoiceDraft.id),
      Math.round(Number(invoiceDraft.quantity || 0) * Number(invoiceDraft.unitPrice || 0) * 100) / 100,
    )
    : 0
  const invoiceReceivableSettlementMaximum = invoiceDraft
    ? Math.min(
      Math.round(Number(invoiceDraft.quantity || 0) * Number(invoiceDraft.unitPrice || 0) * 100) / 100,
      availableReceivableForSupplier(invoiceDraft.supplier, invoiceDraft.id),
    )
    : 0
  const editedHeldBalance = heldBalanceDraft?.id
    ? heldFuelBalancesById.get(heldBalanceDraft.id)
    : undefined

  return (
    <main dir="rtl" className="min-h-full bg-[#f4f7fb] px-4 py-7 text-slate-900 sm:px-7 lg:px-10">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-[#10243c] px-6 py-7 text-white shadow-xl sm:px-9">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-cyan-100"><Fuel className="h-4 w-4" />إدارة الوارد والمسحوبات والأرشيف</div>
            <h1 className="mt-3 text-2xl font-extrabold sm:text-3xl">منصة المحروقات</h1>
            <p className="mt-2 text-sm text-slate-300">سجّل الوارد بالفواتير أو كدين بدون فاتورة، واربط المسحوبات بمصدر مخزونها.</p>
          </div>
            <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setCreditDraft(emptyCreditDraft())} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-sm font-bold text-white hover:bg-white/15"><Plus className="h-4 w-4" />تسجيل مسحوب آجل</button><button type="button" onClick={openNewInvoice} className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-3 text-sm font-bold text-white hover:bg-cyan-400"><Plus className="h-4 w-4" />فاتورة وارد جديدة</button></div>
        </header>

        {error && <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="إغلاق" className="shrink-0"><X className="h-4 w-4" /></button></div>}
        {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {totals.map(type => (
            <article key={type.value} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold text-slate-800">{type.label}</h2>
              <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                <button type="button" onClick={() => setSummaryDialog({ fuelType: type.value, metric: "received" })} className="rounded-xl bg-emerald-50 p-2 hover:ring-2 hover:ring-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"><div className="text-[10px] text-emerald-700">الوارد</div><div className="mt-1 text-sm font-extrabold text-emerald-900">{formatQuantity(type.received)}</div></button>
                <button type="button" onClick={() => setSummaryDialog({ fuelType: type.value, metric: "withdrawn" })} className="rounded-xl bg-amber-50 p-2 hover:ring-2 hover:ring-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"><div className="text-[10px] text-amber-700">المسحوب</div><div className="mt-1 text-sm font-extrabold text-amber-900">{formatQuantity(type.withdrawn)}</div></button>
                <button type="button" onClick={() => setSummaryDialog({ fuelType: type.value, metric: "remaining" })} className="rounded-xl bg-sky-50 p-2 hover:ring-2 hover:ring-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"><div className="text-[10px] text-sky-700">المتبقي</div><div className="mt-1 text-sm font-extrabold text-sky-900">{formatQuantity(type.remaining)}</div></button>
                <button type="button" onClick={() => setSummaryDialog({ fuelType: type.value, metric: "debt" })} className="rounded-xl bg-violet-50 p-2 hover:ring-2 hover:ring-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"><div className="text-[10px] text-violet-700">متبقي دين</div><div className="mt-1 text-sm font-extrabold text-violet-900">{formatQuantity(type.outstandingDebtLiters)}</div></button>
              </div>
              <p className="mt-2 text-center text-[10px] text-slate-500">لتر · الدين محسوب باللتر المكافئ لسعر كل مسحوب آجل</p>
            </article>
          ))}
        </section>

        <nav className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
          {([
            ["dashboard", "الملخص"],
            ["invoices", "فواتير الوارد"],
            ["sales", "المبيعات"],
            ["withdrawals", "المسحوبات"],
            ["debts", "الديون بدون فاتورة"],
            ["report", "التقرير التفصيلي"],
          ] as Array<[Tab, string]>).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)} className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition ${tab === id ? "bg-[#10243c] text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</button>
          ))}
        </nav>

        {tab === "dashboard" && (
          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3"><h2 className="font-bold">آخر فواتير الوارد</h2><button type="button" onClick={() => setTab("invoices")} className="text-xs font-semibold text-cyan-800 hover:underline">عرض الكل</button></div>
              {data.invoices.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">لم تسجل فواتير وارد بعد.</p> : (
                <ul className="mt-3 divide-y">{data.invoices.slice(0, 5).map(invoice => <li key={invoice.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><div className="truncate text-sm font-semibold">{invoice.invoiceNumber} · {invoice.supplier}</div><div className="mt-1 text-xs text-slate-500">{invoice.date} · {fuelLabel(invoice.fuelType)} · {invoice.product}</div></div><div className="shrink-0 text-left text-xs"><div className="font-bold">{formatQuantity(invoice.quantity)} لتر</div><div className="mt-1 text-slate-500">متبقي {formatQuantity(remainingFor(invoice, data.withdrawals, heldFuelBalances))}</div></div></li>)}</ul>
              )}
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3"><h2 className="font-bold">آخر المسحوبات</h2><button type="button" onClick={() => setTab("withdrawals")} className="text-xs font-semibold text-cyan-800 hover:underline">عرض الكل</button></div>
              {data.withdrawals.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">لم تسجل مسحوبات بعد.</p> : (
                <ul className="mt-3 divide-y">{data.withdrawals.slice(0, 5).map(item => { const invoice = invoicesById.get(item.invoiceId); const credit = creditReceiptsById.get(item.creditReceiptId ?? ""); return <li key={item.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><div className="truncate text-sm font-semibold">{item.purpose} · {item.beneficiary}</div><div className="mt-1 text-xs text-slate-500">{item.date} · {invoice?.invoiceNumber ?? (credit ? `دين ${credit.supplier}` : "فاتورة محذوفة")} · سحبه {item.withdrawnBy}</div></div><div className="shrink-0 text-left text-sm font-bold">{formatQuantity(item.quantity)} لتر</div></li> })}</ul>
              )}
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3"><h2 className="font-bold text-amber-950">الدين للمورّدين بدون فواتير</h2><button type="button" onClick={() => setTab("debts")} className="text-xs font-semibold text-amber-900 hover:underline">عرض التفاصيل</button></div>
              <div className="mt-4 text-2xl font-extrabold text-amber-950">{formatMoney(totalFuelDebt)}</div>
              <p className="mt-1 text-xs text-amber-800">{creditReceipts.length} حركة مسجلة · {creditReceipts.filter(item => (unpaidByReceipt.get(item.id) ?? 0) > 0).length} دين غير مسدد بالكامل</p>
            </div>
          </section>
        )}

        {tab !== "dashboard" && (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
              <div>
                <h2 className="font-bold">{tab === "invoices" ? "فواتير الوارد" : tab === "sales" ? "مبيعات السولار" : tab === "withdrawals" ? "سجل المسحوبات" : tab === "debts" ? "المسحوبات الآجلة والديون" : "تقرير الوارد والمسحوبات"}</h2>
                <p className="mt-1 text-xs text-slate-500">{tab === "report" ? "حدد الفترة لمراجعة تفاصيل كل مسحوب ومصدره." : tab === "sales" ? "مبيعات الزبائن المسجلة من فواتير الوارد، مع رصيد كل حساب." : tab === "debts" ? "سجّل ما أخذته بدون فاتورة، وتابع قيمة الدين والتسديدات." : "ابحث برقم الفاتورة أو الشخص أو الصنف أو المستفيد."}</p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                {(tab === "report" || tab === "sales") && <>
                  <label className="text-[10px] font-semibold text-slate-600">من<input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} className="mt-1 block rounded-lg border px-2 py-2 text-xs" /></label>
                  <label className="text-[10px] font-semibold text-slate-600">إلى<input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} className="mt-1 block rounded-lg border px-2 py-2 text-xs" /></label>
                  <button type="button" onClick={exportReport} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold hover:bg-slate-50"><Printer className="h-4 w-4" />{tab === "sales" ? "طباعة المبيعات" : "طباعة التقرير"}</button>
                </>}
                <label className="relative block min-w-48"><Search className="absolute right-3 top-2.5 h-4 w-4 text-slate-400" /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="بحث..." className="w-full rounded-lg border py-2 pr-9 pl-3 text-xs outline-none focus:border-cyan-600" /></label>
                {tab === "invoices" && <>
                  <select aria-label="اختر فاتورة سولار للبيع" value={saleInvoiceSelection} onChange={event => setSaleInvoiceSelection(event.target.value)} className="max-w-64 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                    <option value="">اختر فاتورة سولار للبيع</option>
                    {data.invoices.filter(invoice => invoice.fuelType === "diesel" && remainingFor(invoice, data.withdrawals, heldFuelBalances) > 0).map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.invoiceNumber} · {invoice.supplier} · متبقي {formatQuantity(remainingFor(invoice, data.withdrawals, heldFuelBalances))} لتر</option>)}
                  </select>
                  <button type="button" onClick={() => {
                    const invoice = data.invoices.find(item => item.id === saleInvoiceSelection)
                    if (invoice) openFuelSale(invoice)
                  }} disabled={!saleInvoiceSelection} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"><ShoppingCart className="h-4 w-4" />بيع لزبون</button>
                  <button type="button" onClick={openNewFuelCustomer} className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-white px-3 py-2 text-xs font-semibold text-cyan-900 hover:bg-cyan-50"><Plus className="h-4 w-4" />إضافة زبون</button>
                  <button type="button" onClick={() => void copyFuelCustomers()} disabled={!supplierDirectory || busy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><Copy className="h-4 w-4" />نسخ الزبائن الحاليين</button>
                  <button type="button" onClick={openNewInvoice} className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-800 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-900"><Plus className="h-4 w-4" />فاتورة وارد</button>
                </>}
                {tab === "withdrawals" && <button type="button" onClick={() => openWithdrawal()} disabled={!data.invoices.some(invoice => remainingFor(invoice, data.withdrawals, heldFuelBalances) > 0) && !creditReceipts.some(receipt => receipt.includeInStock && remainingForCredit(receipt, data.withdrawals) > 0)} className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-800 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-900 disabled:cursor-not-allowed disabled:opacity-50"><Plus className="h-4 w-4" />تسجيل مسحوب</button>}
                {tab === "debts" && <button type="button" onClick={() => setCreditDraft(emptyCreditDraft())} className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-800 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-900"><Plus className="h-4 w-4" />تسجيل مسحوب آجل</button>}
                {tab === "debts" && <button type="button" onClick={openNewHeldBalance} disabled={!data.invoices.some(invoice => invoice.fuelType === "diesel" && remainingFor(invoice, data.withdrawals, heldFuelBalances) > 0)} className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"><Plus className="h-4 w-4" />تسجيل رصيد سولار عنده</button>}
              </div>
            </div>

            {tab === "debts" ? (
              <>
                <div className="grid gap-3 border-b bg-amber-50 p-4 sm:grid-cols-4">
                  <div className="text-xs text-amber-950">إجمالي الدين المتبقي: <strong>{formatMoney(totalFuelDebt)}</strong></div>
                  <div className="text-xs text-amber-950">إجمالي المسحوبات الآجلة: <strong>{formatMoney(creditReceipts.reduce((sum, item) => sum + creditAmount(item), 0))}</strong></div>
                  <div className="text-xs text-amber-950">إجمالي التسديدات: <strong>{formatMoney(debtPayments.reduce((sum, item) => sum + item.amount, 0) + data.withdrawals.reduce((sum, item) => sum + (item.settledDebtAmount ?? 0), 0))}</strong></div>
                  <div className="text-xs text-amber-950">دين لك عنده: <strong>{formatMoney(totalFuelReceivable)}</strong></div>
                  <p className="text-[11px] leading-5 text-amber-900 sm:col-span-3">سجل المحروقات مستقل عن دليل الموردين والصندوق؛ لا تُرحّل هذه الحركات إليهما تلقائياً.</p>
                </div>
                {visibleCreditReceipts.length === 0 ? <div className="p-12 text-center text-sm text-slate-500">لا توجد مسحوبات آجلة تطابق البحث. أضف حركة لتسجيل كمية أخذتها بدون فاتورة.</div> : <div className="overflow-x-auto"><table className="w-full min-w-[1050px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["الشخص والتاريخ", "الصنف", "المخزون", "الكمية", "سعر اللتر", "قيمة الدين", "المتبقي", "ملاحظات", "الإجراءات"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{visibleCreditReceipts.map(receipt => { const outstanding = unpaidByReceipt.get(receipt.id) ?? 0; return <tr key={receipt.id} id={`fuel-credit-${receipt.id}`} className="align-top hover:bg-slate-50/70"><td className="px-3 py-3"><div className="font-semibold">{receipt.supplier}</div><div className="mt-1 text-slate-500">{receipt.date}</div></td><td className="px-3 py-3">{fuelLabel(receipt.fuelType)} · {receipt.product}</td><td className="px-3 py-3">{receipt.includeInStock ? `يدخل · المتبقي ${formatQuantity(remainingForCredit(receipt, data.withdrawals))} لتر` : "استهلاك مباشر"}</td><td className="px-3 py-3 font-semibold">{formatQuantity(receipt.quantity)} لتر</td><td className="px-3 py-3">{formatMoney(receipt.unitPrice)}</td><td className="px-3 py-3 font-semibold">{formatMoney(creditAmount(receipt))}</td><td className={`px-3 py-3 font-bold ${outstanding ? "text-rose-700" : "text-emerald-700"}`}>{formatMoney(outstanding)}</td><td className="px-3 py-3">{receipt.notes || "—"}</td><td className="px-3 py-3"><div className="flex flex-wrap gap-1.5">{receipt.includeInStock && remainingForCredit(receipt, data.withdrawals) > 0 && <button type="button" onClick={() => openWithdrawal(`credit:${receipt.id}`)} className="rounded-md bg-cyan-50 px-2 py-1.5 font-semibold text-cyan-900 hover:bg-cyan-100">صرف</button>}{outstanding > 0 && <button type="button" onClick={() => setDebtPaymentDraft({ receiptId: receipt.id, date: new Date().toISOString().slice(0, 10), amount: outstanding, method: "cash", quantity: 0, unitPrice: 0, stockSource: "", notes: "" })} className="rounded-md bg-emerald-50 px-2 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100">تسجيل تسديد</button>}<button type="button" onClick={() => setCreditDraft({ ...receipt })} title="تعديل الدين" className="inline-flex items-center gap-1 rounded-md border px-2 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"><Pencil className="h-3.5 w-3.5" />تعديل</button><button type="button" onClick={() => setCreditDraft({ supplier: receipt.supplier, date: new Date().toISOString().slice(0, 10), fuelType: receipt.fuelType, product: receipt.product, quantity: receipt.quantity, unitPrice: receipt.unitPrice, includeInStock: receipt.includeInStock, notes: receipt.notes })} title="تكرار الحركة" className="inline-flex items-center gap-1 rounded-md border border-cyan-200 px-2 py-1.5 font-semibold text-cyan-900 hover:bg-cyan-50"><Copy className="h-3.5 w-3.5" />تكرار</button><button type="button" onClick={() => void removeCreditReceipt(receipt)} title="حذف" disabled={busy} className="rounded-md p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button></div></td></tr> })}</tbody></table></div>}
                <div className="border-t">
                  <h3 className="px-4 pt-4 font-bold">رصيد السولار المحفوظ عند الأشخاص / في الماتور</h3>
                  {heldFuelBalances.length === 0 ? <p className="p-4 text-sm text-slate-500">لا توجد كميات محفوظة عند الأشخاص. اربط رصيد الأمانة بفاتورة الوارد ثم سجّل الاستهلاك اليومي.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["الشخص والتاريخ", "الصنف", "الكمية الأصلية", "المتبقي", "سعر اللتر", "ملاحظات", "الإجراء"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{heldFuelBalances.map(balance => { const remaining = heldBalanceRemaining(balance, data.withdrawals); return <tr key={balance.id} id={`fuel-held-${balance.id}`}><td className="px-3 py-3"><div className="font-semibold">{heldBalancePerson(balance)}</div><div className="mt-1 text-slate-500">{balance.date}</div>{balance.sourceInvoiceId && <div className="mt-1 text-violet-700">فاتورة الوارد: {data.invoices.find(invoice => invoice.id === balance.sourceInvoiceId)?.invoiceNumber ?? "غير متاحة"}</div>}</td><td className="px-3 py-3">{fuelLabel(balance.fuelType)} · {balance.product}</td><td className="px-3 py-3">{formatQuantity(balance.quantity)} لتر</td><td className="px-3 py-3 font-bold">{formatQuantity(remaining)} لتر</td><td className="px-3 py-3">{formatMoney(balance.unitPrice)} شيكل</td><td className="px-3 py-3">{balance.notes || "—"}</td><td className="px-3 py-3"><div className="flex flex-wrap gap-1.5">{remaining > 0 && <button type="button" onClick={() => setHeldFuelUsageDraft({ balanceId: balance.id, date: new Date().toISOString().slice(0, 10), quantity: 0, notes: "" })} className="rounded-md bg-cyan-50 px-2 py-1.5 font-semibold text-cyan-900 hover:bg-cyan-100">تسجيل استهلاك</button>}<button type="button" onClick={() => setHeldBalanceDraft({ ...balance, heldAt: heldBalancePerson(balance) })} title="تعديل الرصيد" aria-label="تعديل الرصيد" className="rounded-md border p-1.5 text-slate-700 hover:bg-slate-50"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => void removeHeldBalance(balance)} title="حذف الرصيد" aria-label="حذف الرصيد" disabled={busy} className="rounded-md p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button></div></td></tr> })}</tbody></table></div>}
                </div>
                <div className="border-t">
                  <h3 className="px-4 pt-4 font-bold">استهلاك الرصيد وتسوية الدين</h3>
                  {data.withdrawals.filter(item => item.heldFuelBalanceId).length === 0 ? <p className="p-4 text-sm text-slate-500">لم يُسجل استهلاك من الأرصدة المحفوظة بعد.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["التاريخ", "الشخص", "الكمية المستهلكة", "قيمة الاستهلاك", "سداد من الدين", "المتبقي لك بعد مقاصة الفواتير", "ملاحظات", "الإجراءات"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{data.withdrawals.filter(item => item.heldFuelBalanceId).map(item => { const balance = heldFuelBalancesById.get(item.heldFuelBalanceId ?? ""); const value = balance ? Math.round(item.quantity * balance.unitPrice * 100) / 100 : 0; return <tr key={item.id}><td className="px-3 py-3">{item.date}</td><td className="px-3 py-3">{balance ? heldBalancePerson(balance) : "—"}</td><td className="px-3 py-3">{formatQuantity(item.quantity)} لتر</td><td className="px-3 py-3">{formatMoney(value)} شيكل</td><td className="px-3 py-3">{formatMoney(item.settledDebtAmount ?? 0)} شيكل</td><td className="px-3 py-3">{formatMoney(availableReceivableForWithdrawal(item) / 100)} شيكل</td><td className="px-3 py-3">{item.notes || "—"}</td><td className="px-3 py-3"><div className="flex items-center gap-1"><button type="button" onClick={() => setHeldFuelUsageDraft({ id: item.id, balanceId: item.heldFuelBalanceId ?? "", date: item.date, quantity: item.quantity, notes: item.notes ?? "" })} title="تعديل الاستهلاك" aria-label="تعديل الاستهلاك" disabled={busy} className="rounded-md p-1.5 text-cyan-800 hover:bg-cyan-50 disabled:opacity-50"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => void removeWithdrawal(item)} title="حذف الاستهلاك" aria-label="حذف الاستهلاك" disabled={busy} className="rounded-md p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button></div></td></tr> })}</tbody></table></div>}
                </div>
                <div className="border-t">
                  <h3 className="px-4 pt-4 font-bold">سجل تسديدات الديون</h3>
                  {visibleDebtPayments.length === 0 ? <p className="p-4 text-sm text-slate-500">لا توجد تسديدات تطابق البحث.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[750px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["التاريخ", "الشخص", "طريقة التسديد", "الكمية / الفاتورة", "المبلغ", "ملاحظات", "إجراء"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{visibleDebtPayments.map(payment => { const invoice = data.invoices.find(item => item.id === payment.invoiceId); return <tr key={payment.id}><td className="px-3 py-3">{payment.date}</td><td className="px-3 py-3">{creditReceiptsById.get(payment.receiptId)?.supplier ?? "دين محذوف"}</td><td className="px-3 py-3">{payment.method === "fuel" ? "سولار من المخزون" : payment.method === "invoice" ? "مقاصة فاتورة وارد" : "نقداً"}</td><td className="px-3 py-3">{payment.method === "fuel" ? `${formatQuantity(payment.quantity ?? 0)} لتر × ${formatMoney(payment.unitPrice ?? 0)}` : invoice ? invoice.invoiceNumber : "—"}</td><td className="px-3 py-3 font-semibold">{formatMoney(payment.amount)}</td><td className="px-3 py-3">{payment.notes || "—"}</td><td className="px-3 py-3"><div className="flex items-center gap-1"><button type="button" onClick={() => editDebtPayment(payment)} title={payment.method === "invoice" ? "تعديل مقاصة الفاتورة من سجل الفاتورة" : "تعديل التسديد"} disabled={busy || payment.method === "invoice"} className="rounded-md p-1.5 text-cyan-800 hover:bg-cyan-50 disabled:cursor-not-allowed disabled:opacity-40"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => void removeDebtPayment(payment)} title="حذف التسديد" disabled={busy} className="rounded-md p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button></div></td></tr> })}</tbody></table></div>}
                </div>
              </>
            ) : tab === "invoices" ? (
              data.invoices.length === 0 ? <div className="p-12 text-center text-sm text-slate-500">لا توجد فواتير وارد. أضف أول فاتورة للبدء.</div> : <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["رقم الفاتورة", "الشركة والتاريخ", "الصنف", "الوارد", "سعر الوحدة", "دفعها / استلمها", "الموقع الحالي", "المتبقي", "الإجراءات"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{visibleInvoices.map(invoice => { const supplier = supplierForInvoice(invoice); return <tr key={invoice.id} id={`fuel-invoice-${invoice.id}`} className="align-top hover:bg-slate-50/70"><td className="px-3 py-3 font-bold"><button type="button" onClick={() => setInvoiceDetailsId(invoice.id)} className="text-cyan-900 hover:underline">{invoice.invoiceNumber}</button></td><td className="px-3 py-3"><button type="button" onClick={() => openSupplierAccount(invoice.supplier, supplier?.id)} className="text-right font-semibold text-cyan-900 hover:underline">{invoice.supplier}</button>{supplier ? <div className="mt-1 text-slate-500">مورد {supplier.number}{supplier.phone ? ` · ${supplier.phone}` : ""}</div> : <div className="mt-1 text-slate-500">اضغط لفتح حساب المورد أو تسجيله</div>}<div className="mt-1 text-slate-500">{invoice.date}</div>{invoice.debtSettlementAmount && <div className="mt-1 text-amber-800">مقاصة دين: {formatMoney(invoice.debtSettlementAmount)} شيكل</div>}{invoice.receivableSettlementAmount && <div className="mt-1 text-violet-800">خصم مستحقات سولار: {formatMoney(invoice.receivableSettlementAmount)} شيكل</div>}</td><td className="px-3 py-3">{fuelLabel(invoice.fuelType)} · {invoice.product}</td><td className="px-3 py-3 font-semibold">{formatQuantity(invoice.quantity)} لتر</td><td className="px-3 py-3">{formatMoney(invoice.unitPrice)}</td><td className="px-3 py-3"><div>{invoice.paidBy}</div><div className="mt-1 text-slate-500">{invoice.receivedBy}</div></td><td className="px-3 py-3">{invoice.location}</td><td className="px-3 py-3 font-bold text-cyan-900">{formatQuantity(remainingFor(invoice, data.withdrawals, heldFuelBalances))} لتر</td><td className="px-3 py-3"><div className="flex flex-wrap gap-1.5">{remainingFor(invoice, data.withdrawals, heldFuelBalances) > 0 && <button type="button" onClick={() => openWithdrawal(`invoice:${invoice.id}`)} className="rounded-md bg-cyan-50 px-2 py-1.5 font-semibold text-cyan-900 hover:bg-cyan-100">صرف</button>}{(invoice.archiveFileId || invoice.archiveDataUrl) && <button type="button" onClick={() => void openArchive(invoice)} title="عرض الفاتورة المؤرشفة" className="rounded-md bg-violet-50 p-1.5 text-violet-800 hover:bg-violet-100"><Archive className="h-4 w-4" /></button>}<button type="button" onClick={() => { setInvoiceDraft({ ...invoice, supplierId: supplier?.id ?? invoice.supplierId }); setInvoiceFile(null) }} title="تعديل" className="rounded-md border p-1.5 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => void removeInvoice(invoice)} title="حذف" disabled={busy} className="rounded-md p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button></div>{invoice.archiveFileName && <div className="mt-1 text-[10px] text-slate-500">{invoice.archiveFileName}</div>}</td></tr> })}</tbody></table></div>
            ) : tab === "sales" ? (
              filteredFuelSales.length === 0
                ? <div className="p-12 text-center text-sm text-slate-500">لا توجد مبيعات تطابق البحث أو الفترة المحددة.</div>
                : <div className="space-y-4 p-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl bg-emerald-50 p-3"><p className="text-[11px] text-emerald-800">عدد عمليات البيع</p><p className="mt-1 text-lg font-extrabold text-emerald-950">{filteredFuelSales.length.toLocaleString("ar")}</p></div>
                    <div className="rounded-xl bg-cyan-50 p-3"><p className="text-[11px] text-cyan-800">إجمالي اللترات المباعة</p><p className="mt-1 text-lg font-extrabold text-cyan-950">{formatQuantity(filteredFuelSales.reduce((sum, sale) => sum + sale.quantity, 0))} لتر</p></div>
                    <div className="rounded-xl bg-slate-100 p-3"><p className="text-[11px] text-slate-600">إجمالي قيمة المبيعات</p><p className="mt-1 text-lg font-extrabold text-slate-950">{formatMoney(filteredFuelSales.reduce((sum, sale) => sum + sale.amount, 0))} شيكل</p></div>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full min-w-[1050px] text-right text-xs">
                      <thead className="bg-slate-50 text-slate-600"><tr>{["التاريخ / رقم البيع", "الزبون", "فاتورة الوارد", "الصنف", "الكمية", "سعر اللتر", "إجمالي البيع", "رصيد حساب السولار"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead>
                      <tbody className="divide-y divide-slate-100">{filteredFuelSales.map(sale => {
                        const invoice = invoicesById.get(sale.invoiceId)
                        const customer = (data.customers ?? []).find(item => item.id === sale.customerId)
                        const openingBalance = customer ? (customer.openingSide === "debit" ? customer.openingBalance : -customer.openingBalance) : 0
                        const customerSales = (data.sales ?? []).filter(item => item.customerId === sale.customerId).reduce((sum, item) => sum + item.amount, 0)
                        const balance = openingBalance + customerSales
                        return <tr key={sale.id} className="align-top hover:bg-emerald-50/40">
                          <td className="px-3 py-3"><div className="font-semibold">{sale.date}</div><div className="mt-1 font-mono text-[10px] text-slate-500">SOL-{sale.id.slice(0, 8).toUpperCase()}</div></td>
                          <td className="px-3 py-3 font-semibold">{sale.customerName}<span className="mt-1 block text-[10px] font-normal text-slate-500">رقم {sale.customerNumber}</span></td>
                          <td className="px-3 py-3">{invoice ? <button type="button" onClick={() => setInvoiceDetailsId(invoice.id)} className="font-semibold text-cyan-800 hover:underline">{invoice.invoiceNumber} · {invoice.supplier}</button> : "فاتورة غير متاحة"}</td>
                          <td className="px-3 py-3">{invoice ? `${fuelLabel(invoice.fuelType)} · ${invoice.product}` : "سولار"}</td>
                          <td className="px-3 py-3 font-bold tabular-nums">{formatQuantity(sale.quantity)} لتر</td>
                          <td className="px-3 py-3 tabular-nums">{formatMoney(sale.unitPrice)} شيكل</td>
                          <td className="px-3 py-3 font-bold text-emerald-800 tabular-nums">{formatMoney(sale.amount)} شيكل</td>
                          <td className={`px-3 py-3 font-semibold tabular-nums ${balance < 0 ? "text-cyan-800" : "text-rose-700"}`}>{formatMoney(Math.abs(balance))} {balance < 0 ? "دائن للزبون" : "مدين على الزبون · مستحق لنا"}</td>
                        </tr>
                      })}</tbody>
                    </table>
                  </div>
                </div>
            ) : (
              <>
                {tab === "report" && <div className="report-print-logo"><img src={TASWIYAH_LOGO_PATH} alt="شعار تسوية هب" /></div>}
                {tab === "report" && <div className="grid gap-2 border-b bg-slate-50 p-4 text-xs sm:grid-cols-3"><div>المسحوب ضمن الفترة: <strong>{formatQuantity(filteredWithdrawals.reduce((sum, item) => sum + item.quantity, 0))} لتر</strong></div><div>عدد الحركات: <strong>{filteredWithdrawals.length}</strong></div><div>إجمالي الوارد للمخزون: <strong>{formatQuantity(data.invoices.reduce((sum, invoice) => sum + invoice.quantity, 0) + creditReceipts.filter(item => item.includeInStock).reduce((sum, item) => sum + item.quantity, 0))} لتر</strong></div></div>}
                {filteredWithdrawals.length === 0 ? <div className="p-12 text-center text-sm text-slate-500">لا توجد مسحوبات تطابق البحث أو الفترة المحددة.</div> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["تاريخ السحب", "مصدر المحروق", "نوع / صنف المحروق", "الكمية", "من سحبه", "الاستخدام", "لصالح", "الإجراءات"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{filteredWithdrawals.map(item => { const invoice = invoicesById.get(item.invoiceId); const credit = creditReceiptsById.get(item.creditReceiptId ?? ""); const fuel = invoice ?? credit; return <tr key={item.id} id={`fuel-withdrawal-${item.id}`} className="hover:bg-slate-50/70"><td className="px-3 py-3">{item.date}</td><td className="px-3 py-3"><div className="font-semibold">{invoice?.invoiceNumber ?? (credit ? "مسحوب آجل بدون فاتورة" : "مصدر غير متاح")}</div><div className="mt-1 text-slate-500">{fuel?.supplier ?? "—"}</div></td><td className="px-3 py-3">{fuel ? `${fuelLabel(fuel.fuelType)} · ${fuel.product}` : "—"}</td><td className="px-3 py-3 font-bold">{formatQuantity(item.quantity)} لتر</td><td className="px-3 py-3">{item.withdrawnBy}</td><td className="px-3 py-3">{item.purpose}</td><td className="px-3 py-3">{item.beneficiary}</td><td className="px-3 py-3">{item.debtPaymentId ? "مرتبط بتسديد دين" : <div className="flex gap-1.5"><button type="button" onClick={() => setWithdrawalDraft({ ...item })} title="تعديل" className="rounded-md border p-1.5 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => void removeWithdrawal(item)} title="حذف" disabled={busy} className="rounded-md p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button></div>}</td></tr> })}</tbody></table></div>}
                {tab === "report" && <div className="overflow-x-auto border-t"><div className="px-4 pt-4"><h3 className="font-bold">الوارد حسب الفاتورة والتفصيل ضمن الفترة</h3><p className="mt-1 text-xs text-slate-500">يظهر الوارد المسجل لكل فاتورة، وتفاصيل وجهة استخدام المسحوبات المطابقة للفترة المحددة.</p></div><table className="mt-3 w-full min-w-[850px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["الفاتورة / الشركة", "الصنف", "الوارد", "المسحوب ضمن الفترة وتفاصيله", "المتبقي الحالي"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{visibleReportInvoices.map(invoice => { const invoiceItems = filteredWithdrawals.filter(item => item.invoiceId === invoice.id); const periodQuantity = invoiceItems.reduce((sum, item) => sum + item.quantity, 0); return <tr key={invoice.id} className="align-top hover:bg-slate-50/70"><td className="px-3 py-3"><div className="font-bold">{invoice.invoiceNumber}</div><div className="mt-1">{invoice.supplier}</div><div className="mt-1 text-slate-500">{invoice.date}</div></td><td className="px-3 py-3">{fuelLabel(invoice.fuelType)} · {invoice.product}</td><td className="px-3 py-3 font-semibold">{formatQuantity(invoice.quantity)} لتر</td><td className="px-3 py-3"><div className="font-bold">{formatQuantity(periodQuantity)} لتر</div>{invoiceItems.length > 0 && <ul className="mt-1 space-y-1 text-slate-600">{invoiceItems.map(item => <li key={item.id}>{item.date}: {formatQuantity(item.quantity)} لتر إلى {item.purpose} لصالح {item.beneficiary} (سحبه {item.withdrawnBy})</li>)}</ul>}</td><td className="px-3 py-3 font-semibold">{formatQuantity(remainingFor(invoice, data.withdrawals, heldFuelBalances))} لتر</td></tr> })}</tbody></table>{visibleReportInvoices.length === 0 && <p className="p-8 text-center text-sm text-slate-500">لا توجد فواتير وارد تطابق البحث.</p>}{visibleReportCreditReceipts.length > 0 && <><div className="px-4 pt-5"><h3 className="font-bold">الوارد الآجل بدون فاتورة للمخزون</h3></div><table className="mt-3 w-full min-w-[850px] text-right text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{["الشخص / التاريخ", "الصنف", "الوارد", "المسحوب ضمن الفترة وتفاصيله", "المتبقي الحالي"].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{visibleReportCreditReceipts.map(receipt => { const receiptItems = filteredWithdrawals.filter(item => item.creditReceiptId === receipt.id); const periodQuantity = receiptItems.reduce((sum, item) => sum + item.quantity, 0); return <tr key={receipt.id} className="align-top hover:bg-slate-50/70"><td className="px-3 py-3"><div className="font-bold">{receipt.supplier}</div><div className="mt-1 text-slate-500">{receipt.date}</div></td><td className="px-3 py-3">{fuelLabel(receipt.fuelType)} · {receipt.product}</td><td className="px-3 py-3 font-semibold">{formatQuantity(receipt.quantity)} لتر</td><td className="px-3 py-3"><div className="font-bold">{formatQuantity(periodQuantity)} لتر</div>{receiptItems.length > 0 && <ul className="mt-1 space-y-1 text-slate-600">{receiptItems.map(item => <li key={item.id}>{item.date}: {formatQuantity(item.quantity)} لتر إلى {item.purpose} لصالح {item.beneficiary} (سحبه {item.withdrawnBy})</li>)}</ul>}</td><td className="px-3 py-3 font-semibold">{formatQuantity(remainingForCredit(receipt, data.withdrawals))} لتر</td></tr> })}</tbody></table></>}</div>}
              </>
            )}
          </section>
        )}
      </div>

      {summaryDialog && (() => {
        const selectedType = FUEL_TYPES.find(type => type.value === summaryDialog.fuelType)
        const metricLabels: Record<FuelSummaryMetric, string> = {
          received: "تفاصيل الوارد",
          withdrawn: "تفاصيل المسحوبات",
          remaining: "تفاصيل المتبقي ومكانه",
          debt: "تفاصيل الدين المتبقي",
        }
        const typeInvoices = data.invoices.filter(invoice => invoice.fuelType === summaryDialog.fuelType)
        const typeCredits = creditReceipts.filter(receipt => receipt.fuelType === summaryDialog.fuelType)
        const typeHeldBalances = heldFuelBalances.filter(balance => balance.fuelType === summaryDialog.fuelType)
        const typeWithdrawals = data.withdrawals.filter(withdrawal => {
          const balance = typeHeldBalances.find(item => item.id === withdrawal.heldFuelBalanceId)
          const invoice = invoicesById.get(withdrawal.invoiceId)
          const credit = creditReceiptsById.get(withdrawal.creditReceiptId ?? "")
          return balance || invoice?.fuelType === summaryDialog.fuelType || credit?.fuelType === summaryDialog.fuelType
        }).sort((first, second) => second.date.localeCompare(first.date))
        const summaryValue = totals.find(type => type.value === summaryDialog.fuelType)
        return <div role="dialog" aria-modal="true" aria-labelledby="fuel-summary-title" className="fixed inset-0 z-[75] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-4 sm:items-center">
          <section className="my-4 max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="flex items-center justify-between gap-3 border-b px-5 py-4">
              <div><h2 id="fuel-summary-title" className="text-lg font-bold">{selectedType?.label} · {metricLabels[summaryDialog.metric]}</h2><p className="mt-1 text-xs text-slate-500">اضغط على أي رقم في ملخص المحروقات لعرض تفاصيله.</p></div>
              <button type="button" onClick={() => setSummaryDialog(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </header>
            <div className="max-h-[calc(90vh-130px)] overflow-auto p-4">
              {summaryDialog.metric === "received" && <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-right text-sm"><thead className="bg-slate-50 text-xs text-slate-600"><tr>{["المورّد / مصدر الوارد", "رقم الفاتورة", "التاريخ", "الصنف", "الكمية الواردة"].map(label => <th key={label} className="px-3 py-3">{label}</th>)}</tr></thead><tbody className="divide-y">{typeInvoices.map(invoice => <tr key={invoice.id} role="link" tabIndex={0} title="الانتقال إلى الفاتورة" onClick={() => openFuelRecord("invoices", `fuel-invoice-${invoice.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("invoices", `fuel-invoice-${invoice.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3 font-semibold">{invoice.supplier}</td><td className="px-3 py-3">{invoice.invoiceNumber}</td><td className="px-3 py-3">{invoice.date}</td><td className="px-3 py-3">{invoice.product}</td><td className="px-3 py-3 font-bold">{formatQuantity(invoice.quantity)} لتر</td></tr>)}{typeCredits.filter(receipt => receipt.includeInStock).map(receipt => <tr key={receipt.id} role="link" tabIndex={0} title="الانتقال إلى سجل الوارد الآجل" onClick={() => openFuelRecord("debts", `fuel-credit-${receipt.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("debts", `fuel-credit-${receipt.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3 font-semibold">{receipt.supplier} · وارد آجل</td><td className="px-3 py-3">بدون فاتورة</td><td className="px-3 py-3">{receipt.date}</td><td className="px-3 py-3">{receipt.product}</td><td className="px-3 py-3 font-bold">{formatQuantity(receipt.quantity)} لتر</td></tr>)}{typeHeldBalances.filter(balance => !balance.sourceInvoiceId).map(balance => <tr key={balance.id} role="link" tabIndex={0} title="الانتقال إلى سجل الأمانة" onClick={() => openFuelRecord("debts", `fuel-held-${balance.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("debts", `fuel-held-${balance.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3 font-semibold">{heldBalancePerson(balance)} · أمانة مستقلة</td><td className="px-3 py-3">بدون فاتورة</td><td className="px-3 py-3">{balance.date}</td><td className="px-3 py-3">{balance.product}</td><td className="px-3 py-3 font-bold">{formatQuantity(balance.quantity)} لتر</td></tr>)}</tbody></table>{typeInvoices.length === 0 && !typeCredits.some(receipt => receipt.includeInStock) && !typeHeldBalances.some(balance => !balance.sourceInvoiceId) && <p className="p-8 text-center text-sm text-slate-500">لا يوجد وارد مسجل لهذا النوع.</p>}</div>}
              {summaryDialog.metric === "withdrawn" && <div className="overflow-x-auto"><table className="w-full min-w-[750px] text-right text-sm"><thead className="bg-slate-50 text-xs text-slate-600"><tr>{["التاريخ", "المصدر", "المورّد / الشخص", "سبب السحب", "لصالح", "الكمية"].map(label => <th key={label} className="px-3 py-3">{label}</th>)}</tr></thead><tbody className="divide-y">{typeWithdrawals.map(withdrawal => { const balance = typeHeldBalances.find(item => item.id === withdrawal.heldFuelBalanceId); const invoice = invoicesById.get(withdrawal.invoiceId); const credit = creditReceiptsById.get(withdrawal.creditReceiptId ?? ""); return <tr key={withdrawal.id} role="link" tabIndex={0} title="الانتقال إلى حركة السحب" onClick={() => openFuelRecord("withdrawals", `fuel-withdrawal-${withdrawal.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("withdrawals", `fuel-withdrawal-${withdrawal.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3">{withdrawal.date}</td><td className="px-3 py-3">{balance ? `أمانة · ${data.invoices.find(item => item.id === balance.sourceInvoiceId)?.invoiceNumber ?? "رصيد مستقل"}` : invoice?.invoiceNumber ?? (credit ? "دين بدون فاتورة" : "مصدر غير متاح")}</td><td className="px-3 py-3">{balance ? heldBalancePerson(balance) : invoice?.supplier ?? credit?.supplier ?? "—"}</td><td className="px-3 py-3">{withdrawal.purpose}</td><td className="px-3 py-3">{withdrawal.beneficiary}</td><td className="px-3 py-3 font-bold">{formatQuantity(withdrawal.quantity)} لتر</td></tr>})}</tbody></table>{typeWithdrawals.length === 0 && <p className="p-8 text-center text-sm text-slate-500">لا توجد مسحوبات مسجلة لهذا النوع.</p>}</div>}
              {summaryDialog.metric === "remaining" && <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-right text-sm"><thead className="bg-slate-50 text-xs text-slate-600"><tr>{["المتبقي عند", "المصدر", "الصنف", "الكمية المتبقية"].map(label => <th key={label} className="px-3 py-3">{label}</th>)}</tr></thead><tbody className="divide-y">{typeInvoices.map(invoice => ({ invoice, remaining: remainingFor(invoice, data.withdrawals, heldFuelBalances) })).filter(item => item.remaining > 0).map(({ invoice, remaining }) => <tr key={invoice.id} role="link" tabIndex={0} title="الانتقال إلى الفاتورة" onClick={() => openFuelRecord("invoices", `fuel-invoice-${invoice.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("invoices", `fuel-invoice-${invoice.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3">{invoice.location || "المخزون"}</td><td className="px-3 py-3">{invoice.supplier} · {invoice.invoiceNumber}</td><td className="px-3 py-3">{invoice.product}</td><td className="px-3 py-3 font-bold">{formatQuantity(remaining)} لتر</td></tr>)}{typeCredits.filter(receipt => receipt.includeInStock).map(receipt => ({ receipt, remaining: remainingForCredit(receipt, data.withdrawals) })).filter(item => item.remaining > 0).map(({ receipt, remaining }) => <tr key={receipt.id} role="link" tabIndex={0} title="الانتقال إلى سجل الوارد الآجل" onClick={() => openFuelRecord("debts", `fuel-credit-${receipt.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("debts", `fuel-credit-${receipt.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3">مخزون المحروقات</td><td className="px-3 py-3">{receipt.supplier} · وارد آجل</td><td className="px-3 py-3">{receipt.product}</td><td className="px-3 py-3 font-bold">{formatQuantity(remaining)} لتر</td></tr>)}{typeHeldBalances.map(balance => ({ balance, remaining: heldBalanceRemaining(balance, data.withdrawals) })).filter(item => item.remaining > 0).map(({ balance, remaining }) => <tr key={balance.id} role="link" tabIndex={0} title="الانتقال إلى سجل الأمانة" onClick={() => openFuelRecord("debts", `fuel-held-${balance.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("debts", `fuel-held-${balance.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3 font-semibold">{heldBalancePerson(balance)}</td><td className="px-3 py-3">{data.invoices.find(item => item.id === balance.sourceInvoiceId)?.invoiceNumber ?? "أمانة غير مرتبطة بفاتورة"}</td><td className="px-3 py-3">{balance.product}</td><td className="px-3 py-3 font-bold">{formatQuantity(remaining)} لتر</td></tr>)}</tbody></table>{(summaryValue?.remaining ?? 0) <= 0 && <p className="p-8 text-center text-sm text-slate-500">لا يوجد رصيد متبقٍ لهذا النوع.</p>}<p className="mt-3 rounded-lg bg-sky-50 p-3 text-xs text-sky-900">الإجمالي المتبقي: <strong>{formatQuantity(summaryValue?.remaining ?? 0)} لتر</strong></p></div>}
              {summaryDialog.metric === "debt" && <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-right text-sm"><thead className="bg-slate-50 text-xs text-slate-600"><tr>{["الشخص / المورّد", "تاريخ الدين", "الصنف", "الدين المتبقي", "ما يعادله باللتر"].map(label => <th key={label} className="px-3 py-3">{label}</th>)}</tr></thead><tbody className="divide-y">{typeCredits.map(receipt => ({ receipt, amount: unpaidByReceipt.get(receipt.id) ?? 0 })).filter(item => item.amount > 0).map(({ receipt, amount }) => <tr key={receipt.id} role="link" tabIndex={0} title="الانتقال إلى سجل الدين" onClick={() => openFuelRecord("debts", `fuel-credit-${receipt.id}`)} onKeyDown={event => { if (event.key === "Enter") openFuelRecord("debts", `fuel-credit-${receipt.id}`) }} className="cursor-pointer hover:bg-emerald-50"><td className="px-3 py-3 font-semibold">{receipt.supplier}</td><td className="px-3 py-3">{receipt.date}</td><td className="px-3 py-3">{receipt.product}</td><td className="px-3 py-3 font-bold">{formatMoney(amount)} شيكل</td><td className="px-3 py-3">{formatQuantity(amount / receipt.unitPrice)} لتر</td></tr>)}</tbody></table>{!typeCredits.some(receipt => (unpaidByReceipt.get(receipt.id) ?? 0) > 0) && <p className="p-8 text-center text-sm text-slate-500">لا يوجد دين متبقٍ لهذا النوع.</p>}<p className="mt-3 rounded-lg bg-violet-50 p-3 text-xs text-violet-900">إجمالي الدين المتبقي: <strong>{formatMoney(typeCredits.reduce((sum, receipt) => sum + (unpaidByReceipt.get(receipt.id) ?? 0), 0))} شيكل</strong> · ما يعادله {formatQuantity(summaryValue?.outstandingDebtLiters ?? 0)} لتر</p></div>}
            </div>
          </section>
        </div>
      })()}

      {supplierAccount && (() => {
        const supplier = suppliers.find(item => item.id === supplierAccount.supplierId)
          ?? suppliers.find(item => normalizeSupplierName(item.name) === normalizeSupplierName(supplierAccount.name))
        const name = supplier?.name ?? supplierAccount.name
        const supplierInvoices = data.invoices
          .filter(invoice => supplier && invoice.supplierId
            ? invoice.supplierId === supplier.id
            : normalizeSupplierName(invoice.supplier) === normalizeSupplierName(name))
          .sort((first, second) => second.date.localeCompare(first.date))
        const totalLiters = supplierInvoices.reduce((sum, invoice) => sum + invoice.quantity, 0)
        const totalValue = supplierInvoices.reduce((sum, invoice) => sum + invoice.quantity * invoice.unitPrice, 0)
        return <div role="dialog" aria-modal="true" aria-labelledby="fuel-supplier-account-title" className="fixed inset-0 z-[75] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-4 sm:items-center">
          <section className="my-4 max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b px-5 py-4">
              <div>
                <h2 id="fuel-supplier-account-title" className="text-lg font-bold">حساب المورد · {name}</h2>
                {supplier ? <p className="mt-1 text-sm text-slate-600">رقم المورد: <strong>{supplier.number}</strong>{supplier.phone && <> · الهاتف: <strong dir="ltr">{supplier.phone}</strong></>}</p>
                  : <p className="mt-1 text-xs text-amber-800">هذا الاسم غير مربوط بمورد مسجل في دليل الموردين.</p>}
              </div>
              <button type="button" onClick={() => setSupplierAccount(null)} aria-label="إغلاق حساب المورد" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </header>
            <div className="max-h-[calc(90vh-90px)] space-y-4 overflow-auto p-4 sm:p-5">
              {!supplier && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                <span>سجّل المورد برقم واسم، وسيتم ربط فواتيره الحالية به.</span>
                <button type="button" onClick={() => openNewSupplier(name)} disabled={!supplierDirectory} className="rounded-lg bg-amber-800 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">تسجيل المورد</button>
              </div>}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-cyan-50 p-3 text-sm">عدد الفواتير <strong className="mr-1">{supplierInvoices.length}</strong></div>
                <div className="rounded-xl bg-emerald-50 p-3 text-sm">إجمالي الكمية <strong className="mr-1">{formatQuantity(totalLiters)} لتر</strong></div>
                <div className="rounded-xl bg-violet-50 p-3 text-sm">إجمالي قيمة الفواتير <strong className="mr-1">{formatMoney(totalValue)} شيكل</strong></div>
              </div>
              {supplierInvoices.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">لا توجد فواتير وارد مسجلة لهذا المورد.</p> : <div className="overflow-x-auto rounded-xl border">
                <table className="w-full min-w-[780px] text-right text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-600"><tr>{["الفاتورة والتاريخ", "الصنف", "الكمية", "سعر اللتر", "قيمة الفاتورة", "المتبقي"].map(label => <th key={label} className="px-3 py-3">{label}</th>)}</tr></thead>
                  <tbody className="divide-y">{supplierInvoices.map(invoice => <tr key={invoice.id} role="link" tabIndex={0} title="اضغط لعرض تفاصيل الفاتورة" onClick={() => setInvoiceDetailsId(invoice.id)} onKeyDown={event => { if (event.key === "Enter") setInvoiceDetailsId(invoice.id) }} className="cursor-pointer hover:bg-cyan-50">
                    <td className="px-3 py-3"><strong>{invoice.invoiceNumber}</strong><div className="mt-1 text-xs text-slate-500">{invoice.date}</div></td>
                    <td className="px-3 py-3">{fuelLabel(invoice.fuelType)} · {invoice.product}</td>
                    <td className="px-3 py-3 font-semibold">{formatQuantity(invoice.quantity)} لتر</td>
                    <td className="px-3 py-3">{formatMoney(invoice.unitPrice)} شيكل</td>
                    <td className="px-3 py-3 font-semibold">{formatMoney(invoice.quantity * invoice.unitPrice)} شيكل</td>
                    <td className="px-3 py-3">{formatQuantity(remainingFor(invoice, data.withdrawals, heldFuelBalances))} لتر</td>
                  </tr>)}</tbody>
                </table>
              </div>}
            </div>
          </section>
        </div>
      })()}

      {invoiceDetailsId && (() => {
        const invoice = data.invoices.find(item => item.id === invoiceDetailsId)
        if (!invoice) return null
        const supplier = supplierForInvoice(invoice)
        const remaining = remainingFor(invoice, data.withdrawals, heldFuelBalances)
        const invoiceSales = (data.sales ?? []).filter(sale => sale.invoiceId === invoice.id)
        return <div role="dialog" aria-modal="true" aria-labelledby="fuel-invoice-details-title" className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-4 sm:items-center">
          <section className="my-4 w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
            <header className="flex items-start justify-between gap-3">
              <div><h2 id="fuel-invoice-details-title" className="text-lg font-bold">تفاصيل الفاتورة {invoice.invoiceNumber}</h2><p className="mt-1 text-sm text-slate-600">{invoice.supplier}{supplier ? ` · مورد ${supplier.number}` : ""} · {invoice.date}</p></div>
              <button type="button" onClick={() => setInvoiceDetailsId(null)} aria-label="إغلاق تفاصيل الفاتورة" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </header>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg bg-slate-50 p-3 text-sm">الصنف: <strong>{fuelLabel(invoice.fuelType)} · {invoice.product}</strong></div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">المورد: <strong>{supplier ? `${supplier.number} · ${supplier.name}` : invoice.supplier}</strong>{supplier?.phone && <div className="mt-1 text-xs text-slate-500">الهاتف: <span dir="ltr">{supplier.phone}</span></div>}</div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">الكمية: <strong>{formatQuantity(invoice.quantity)} لتر</strong></div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">سعر اللتر: <strong>{formatMoney(invoice.unitPrice)} شيكل</strong></div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">قيمة الفاتورة: <strong>{formatMoney(invoice.quantity * invoice.unitPrice)} شيكل</strong></div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">المتبقي من الكمية: <strong>{formatQuantity(remaining)} لتر</strong></div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">دفعها: <strong>{invoice.paidBy || "—"}</strong></div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm">استلمها: <strong>{invoice.receivedBy || "—"}</strong></div>
              <div className="rounded-lg bg-slate-50 p-3 text-sm sm:col-span-2">مكان الكمية: <strong>{invoice.location || "—"}</strong></div>
            </div>
            {!!invoiceSales.length && <section className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <h3 className="text-sm font-bold text-emerald-950">المبيعات المرتبطة بهذه الفاتورة</h3>
              {invoiceSales.map(sale => <div key={sale.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs"><span>{sale.date} · {sale.customerName} ({sale.customerNumber})</span><span className="font-semibold">{formatQuantity(sale.quantity)} لتر × {formatMoney(sale.unitPrice)} = {formatMoney(sale.amount)} شيكل</span></div>)}
            </section>}
            <div className="flex flex-wrap justify-end gap-2">
              {(invoice.archiveFileId || invoice.archiveDataUrl) && <button type="button" onClick={() => void openArchive(invoice)} className="inline-flex items-center gap-2 rounded-lg border border-violet-200 px-3 py-2 text-sm font-semibold text-violet-900 hover:bg-violet-50"><Archive className="h-4 w-4" />عرض صورة / PDF الفاتورة</button>}
              {invoice.fuelType === "diesel" && <button type="button" onClick={() => openFuelSale(invoice)} disabled={remaining <= 0 || !supplierDirectory} title={remaining <= 0 ? "لا توجد كمية متبقية للبيع" : "تسجيل بيع آجل لزبون من هذه الفاتورة"} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"><ShoppingCart className="h-4 w-4" />بيع لزبون</button>}
              <button type="button" onClick={() => { setInvoiceDetailsId(null); setSupplierAccount(null); setInvoiceDraft({ ...invoice, supplierId: supplier?.id ?? invoice.supplierId }); setInvoiceFile(null) }} disabled={invoiceSales.length > 0} title={invoiceSales.length > 0 ? "لا يمكن تعديل فاتورة مرتبطة بمبيعات" : "تعديل الفاتورة"} className="inline-flex items-center gap-2 rounded-lg bg-cyan-800 px-4 py-2 text-sm font-bold text-white hover:bg-cyan-900 disabled:cursor-not-allowed disabled:opacity-45"><Pencil className="h-4 w-4" />تعديل الفاتورة</button>
            </div>
          </section>
        </div>
      })()}

      {fuelSaleDraft && (() => {
        const invoice = data.invoices.find(item => item.id === fuelSaleDraft.invoiceId)
        const available = invoice ? remainingFor(invoice, data.withdrawals, heldFuelBalances) : 0
        const saleableInvoices = data.invoices.filter(item =>
          item.fuelType === "diesel"
          && (item.id === fuelSaleDraft.invoiceId || remainingFor(item, data.withdrawals, heldFuelBalances) > 0)
        )
        const customers = [...(data.customers ?? [])].sort((left, right) => left.number.localeCompare(right.number, undefined, { numeric: true }))
        const query = fuelSaleCustomerSearch.trim().toLocaleLowerCase("ar")
        const matchingCustomers = customers.filter(customer => !query || `${customer.number} ${customer.name} ${customer.phone}`.toLocaleLowerCase("ar").includes(query))
        const selectedCustomer = customers.find(customer => customer.id === fuelSaleDraft.customerId)
        const previousSales = (data.sales ?? []).filter(sale => sale.customerId === selectedCustomer?.id)
        const openingBalance = selectedCustomer ? (selectedCustomer.openingSide === "debit" ? selectedCustomer.openingBalance : -selectedCustomer.openingBalance) : 0
        const customerBalance = openingBalance + previousSales.reduce((sum, sale) => sum + sale.amount, 0)
        const saleTotal = Math.round(Number(fuelSaleDraft.quantity || 0) * Number(fuelSaleDraft.unitPrice || 0) * 100) / 100
        return <div role="dialog" aria-modal="true" aria-labelledby="fuel-sale-title" className="fixed inset-0 z-[85] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-4 sm:items-center">
          <form onSubmit={event => void submitFuelSale(event)} className="my-4 w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
            <header className="flex items-start justify-between gap-3"><div><h2 id="fuel-sale-title" className="text-lg font-bold">بيع سولار لزبون</h2><p className="mt-1 text-xs leading-5 text-slate-500">فاتورة الوارد {invoice?.invoiceNumber ?? "غير متاحة"} · المتاح للبيع {formatQuantity(available)} لتر. البيع ورصيد الزبون محفوظان في حسابات السولار المستقلة.</p></div><button type="button" onClick={() => setFuelSaleDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></header>
            {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={`${labelClass()} sm:col-span-2`}>
                <span>فاتورة مصدر السولار</span>
                <select
                  required
                  value={fuelSaleDraft.invoiceId}
                  onChange={event => setFuelSaleDraft({ ...fuelSaleDraft, invoiceId: event.target.value })}
                  className={inputClass()}
                >
                  {saleableInvoices.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.invoiceNumber} · {item.supplier} · المتبقي {formatQuantity(remainingFor(item, data.withdrawals, heldFuelBalances))} لتر
                    </option>
                  ))}
                </select>
                <span className="font-normal text-slate-500">الكمية المسموحة تتبع المتبقي في الفاتورة المختارة، ولا يوجد سقف ثابت 20 لتر.</span>
              </label>
              <div className="space-y-2 sm:col-span-2">
                <label className={labelClass()}><span>ابحث عن زبون السولار</span><div className="relative"><Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input type="search" value={fuelSaleCustomerSearch} onChange={event => setFuelSaleCustomerSearch(event.target.value)} placeholder="رقم الزبون أو اسمه أو هاتفه" className={`${inputClass()} pr-9`} /></div></label>
                <select required aria-label="اختيار زبون السولار" value={fuelSaleDraft.customerId} onChange={event => setFuelSaleDraft({ ...fuelSaleDraft, customerId: event.target.value })} className={inputClass()}><option value="">اختر الزبون من الحسابات المستقلة</option>{matchingCustomers.map(customer => <option key={customer.id} value={customer.id}>{customer.number} · {customer.name}{customer.phone ? ` · ${customer.phone}` : ""}</option>)}</select>
                {!customers.length && <p className="text-[11px] text-amber-800">أضف زبوناً جديداً أو انسخ الزبائن الحاليين من شريط فواتير الوارد.</p>}
                {query && !matchingCustomers.length && <p className="text-[11px] text-slate-500">لا يوجد زبون مطابق لهذا البحث.</p>}
                {selectedCustomer && <p className="rounded-lg bg-cyan-50 px-3 py-2 text-xs text-cyan-950">رصيد حساب السولار للزبون: <strong>{formatMoney(Math.abs(customerBalance))} {customerBalance < 0 ? "لصالح الزبون" : "مستحق لنا"}</strong> · {previousSales.length.toLocaleString("ar")} عملية بيع سابقة</p>}
              </div>
              <label className={labelClass()}><span>تاريخ البيع</span><input required type="date" value={fuelSaleDraft.date} onChange={event => setFuelSaleDraft({ ...fuelSaleDraft, date: event.target.value })} className={inputClass()} /></label>
              <label className={labelClass()}><span>الكمية المباعة (لتر)</span><input required type="number" min="0.01" max={available} step="0.01" value={fuelSaleDraft.quantity || ""} onChange={event => setFuelSaleDraft({ ...fuelSaleDraft, quantity: Number(event.target.value) })} className={inputClass()} /><span className="font-normal text-slate-500">المتاح للبيع من هذه الفاتورة: {formatQuantity(available)} لتر</span></label>
              <label className={labelClass()}><span>سعر بيع اللتر (شيكل)</span><input required type="number" min="0.01" step="0.01" value={fuelSaleDraft.unitPrice || ""} onChange={event => setFuelSaleDraft({ ...fuelSaleDraft, unitPrice: Number(event.target.value) })} className={inputClass()} /></label>
              <div className="flex items-end"><div className="w-full rounded-lg bg-emerald-50 p-3 text-sm text-emerald-950">إجمالي البيع: <strong>{formatMoney(saleTotal)} شيكل</strong></div></div>
            </div>
            <p className="rounded-lg bg-slate-50 p-3 text-[11px] leading-5 text-slate-600">سيُسجل مبلغ البيع على حساب زبون السولار المستقل، ولن يُضاف أو يتزامن مع دليل الحسابات العام.</p>
            <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => setFuelSaleDraft(null)} className="rounded-xl border px-4 py-2.5 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy || !customers.length} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"><ShoppingCart className="h-4 w-4" />{busy ? "جارٍ تسجيل البيع..." : "تأكيد البيع على الحساب"}</button></div>
          </form>
        </div>
      })()}

      {fuelCustomerDraft && <div role="dialog" aria-modal="true" aria-labelledby="fuel-customer-title" className="fixed inset-0 z-[95] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-4 sm:items-center">
        <form onSubmit={event => void submitFuelCustomer(event)} className="my-4 w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
          <header className="flex items-center justify-between gap-3"><div><h2 id="fuel-customer-title" className="text-lg font-bold">إضافة زبون لحسابات السولار</h2><p className="mt-1 text-xs text-slate-500">هذا الحساب مستقل عن دليل الحسابات العام.</p></div><button type="button" onClick={() => setFuelCustomerDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></header>
          {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</p>}
          <label className={labelClass()}><span>رقم الزبون</span><input required inputMode="numeric" pattern="[0-9]+" min="1" value={fuelCustomerDraft.number} onChange={event => setFuelCustomerDraft({ ...fuelCustomerDraft, number: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>اسم الزبون</span><input required value={fuelCustomerDraft.name} onChange={event => setFuelCustomerDraft({ ...fuelCustomerDraft, name: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>رقم الهاتف (اختياري)</span><input dir="ltr" value={fuelCustomerDraft.phone} onChange={event => setFuelCustomerDraft({ ...fuelCustomerDraft, phone: event.target.value })} className={inputClass()} /></label>
          <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => setFuelCustomerDraft(null)} className="rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy} className="rounded-lg bg-cyan-800 px-4 py-2 text-sm font-bold text-white hover:bg-cyan-900 disabled:opacity-50">{busy ? "جارٍ الحفظ..." : "حفظ في حسابات السولار"}</button></div>
        </form>
      </div>}

      {supplierDraft && <div role="dialog" aria-modal="true" aria-labelledby="fuel-supplier-create-title" className="fixed inset-0 z-[85] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-4 sm:items-center">
        <form onSubmit={event => void submitSupplier(event)} className="my-4 w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
          <header className="flex items-center justify-between gap-3"><div><h2 id="fuel-supplier-create-title" className="text-lg font-bold">تسجيل مورد جديد</h2><p className="mt-1 text-xs text-slate-500">سيضاف المورد إلى دليل الموردين، ويرتبط بالفاتورة الحالية.</p></div><button type="button" onClick={() => setSupplierDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></header>
          {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</div>}
          <label className={labelClass()}><span>رقم المورد</span><input required inputMode="numeric" pattern="[0-9]+" min="1" value={supplierDraft.number} onChange={event => setSupplierDraft({ ...supplierDraft, number: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>اسم المورد</span><input required value={supplierDraft.name} onChange={event => setSupplierDraft({ ...supplierDraft, name: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>رقم الهاتف (اختياري)</span><input dir="ltr" value={supplierDraft.phone} onChange={event => setSupplierDraft({ ...supplierDraft, phone: event.target.value })} className={inputClass()} /></label>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setSupplierDraft(null)} className="rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy} className="rounded-lg bg-cyan-800 px-4 py-2 text-sm font-bold text-white hover:bg-cyan-900 disabled:opacity-50">حفظ المورد</button></div>
        </form>
      </div>}

      {invoiceDraft && <div role="dialog" aria-modal="true" aria-labelledby="fuel-invoice-title" className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"><form onSubmit={event => void submitInvoice(event)} className="my-4 w-full max-w-3xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-center justify-between gap-3"><div><h2 id="fuel-invoice-title" className="text-lg font-bold">{invoiceDraft.id ? "تعديل فاتورة وارد" : "تسجيل فاتورة وارد"}</h2><p className="mt-1 text-xs text-slate-500">رقم الفاتورة يُنشأ تلقائياً، ويمكن تعديله إذا لزم.</p></div><button type="button" onClick={() => setInvoiceDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className={labelClass()}><span>رقم الفاتورة</span><input required value={invoiceDraft.invoiceNumber} onChange={event => setInvoiceDraft({ ...invoiceDraft, invoiceNumber: event.target.value })} className={inputClass()} /></label>
          <div className={labelClass()}>
            <span>المورد المسجل ورقمه</span>
            <select value={invoiceDraft.supplierId ?? suppliers.find(item => normalizeSupplierName(item.name) === normalizeSupplierName(invoiceDraft.supplier))?.id ?? ""} onChange={event => {
              const supplier = suppliers.find(item => item.id === event.target.value)
              setInvoiceDraft({ ...invoiceDraft, supplierId: supplier?.id, supplier: supplier?.name ?? invoiceDraft.supplier })
            }} className={inputClass()} disabled={!supplierDirectory}>
              <option value="">{supplierDirectory ? "اختر موردًا مسجلاً أو اكتب الاسم أدناه" : "جارٍ تحميل دليل الموردين..."}</option>
              {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>مورد {supplier.number} · {supplier.name}{supplier.phone ? ` · ${supplier.phone}` : ""}</option>)}
            </select>
            <div className="flex items-center justify-between gap-2 font-normal">
              <span>{supplierDirectoryError || "رقم المورد والهاتف محفوظان في دليل الموردين."}</span>
              <button type="button" onClick={() => openNewSupplier(invoiceDraft.supplier)} className="shrink-0 text-cyan-800 hover:underline">إضافة مورد جديد</button>
            </div>
          </div>
          <label className={labelClass()}><span>اسم الشركة المورّدة</span><input required value={invoiceDraft.supplier} onChange={event => setInvoiceDraft({ ...invoiceDraft, supplier: event.target.value, ...(normalizeSupplierName(invoiceDraft.supplier) !== normalizeSupplierName(event.target.value) ? { supplierId: undefined, receivableSettlementAmount: undefined } : {}), ...(invoiceDraft.debtSettlementReceiptId && normalizeSupplierName(creditReceiptsById.get(invoiceDraft.debtSettlementReceiptId)?.supplier ?? "") !== normalizeSupplierName(event.target.value) ? { debtSettlementReceiptId: "", debtSettlementAmount: undefined } : {}) })} className={inputClass()} /></label>
          <label className={labelClass()}><span>تاريخ الفاتورة</span><input required type="date" value={invoiceDraft.date} onChange={event => setInvoiceDraft({ ...invoiceDraft, date: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>نوع المحروق</span><select value={invoiceDraft.fuelType} onChange={event => setInvoiceDraft({ ...invoiceDraft, fuelType: event.target.value as FuelType })} className={inputClass()}>{FUEL_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
          <label className={labelClass()}><span>اسم الصنف / المحروق</span><input required value={invoiceDraft.product} onChange={event => setInvoiceDraft({ ...invoiceDraft, product: event.target.value })} placeholder="مثال: سولار للمولد" className={inputClass()} /></label>
          <label className={labelClass()}><span>الكمية الواردة (لتر)</span><input required type="number" min="0.01" step="0.01" value={invoiceDraft.quantity || ""} onChange={event => setInvoiceDraft({ ...invoiceDraft, quantity: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={labelClass()}><span>سعر اللتر / الوحدة</span><input required type="number" min="0" step="0.01" value={invoiceDraft.unitPrice} onChange={event => setInvoiceDraft({ ...invoiceDraft, unitPrice: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={labelClass()}><span>من قام بالدفع</span><input required value={invoiceDraft.paidBy} onChange={event => setInvoiceDraft({ ...invoiceDraft, paidBy: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>من استلم الكمية</span><input required value={invoiceDraft.receivedBy} onChange={event => setInvoiceDraft({ ...invoiceDraft, receivedBy: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>مكان وجود الكمية حالياً</span><input required value={invoiceDraft.location} onChange={event => setInvoiceDraft({ ...invoiceDraft, location: event.target.value })} className={inputClass()} /></label>
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:col-span-2 lg:col-span-3">
            <div><h3 className="text-sm font-bold text-amber-950">مقاصة الفاتورة مع دين سابق (اختياري)</h3><p className="mt-1 text-xs leading-5 text-amber-900">تُخصم قيمة المقاصة من الدين المستحق لنفس المورّد، ولا تتجاوز إجمالي الفاتورة أو المتبقي من الدين.</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={labelClass()}><span>الدين المراد مقاصته</span><select value={invoiceDraft.debtSettlementReceiptId ?? ""} onChange={event => {
                const receipt = invoiceSettlementOptions.find(item => item.id === event.target.value)
                const max = receipt
                  ? Math.min(unpaidForReceipt(receipt, debtPayments, data.withdrawals, invoiceDraft.id), Math.round(Number(invoiceDraft.quantity || 0) * Number(invoiceDraft.unitPrice || 0) * 100) / 100)
                  : 0
                setInvoiceDraft({
                  ...invoiceDraft,
                  debtSettlementReceiptId: receipt?.id ?? "",
                  debtSettlementAmount: receipt ? Math.round(max * 100) / 100 : undefined,
                })
              }} className={inputClass()}><option value="">بدون مقاصة</option>{invoiceSettlementOptions.map(receipt => <option key={receipt.id} value={receipt.id}>{receipt.supplier} · {receipt.date} · متبقي {formatMoney(unpaidForReceipt(receipt, debtPayments, data.withdrawals, invoiceDraft.id))}</option>)}</select>{invoiceDraft.supplier.trim() && invoiceSettlementOptions.length === 0 && <span className="font-normal text-slate-500">لا يوجد دين مفتوح مسجل بالاسم نفسه.</span>}</label>
              {invoiceDraft.debtSettlementReceiptId && <label className={labelClass()}><span>مبلغ المقاصة (شيكل)</span><input required type="number" min="0.01" step="0.01" max={invoiceSettlementMaximum} value={invoiceDraft.debtSettlementAmount || ""} onChange={event => setInvoiceDraft({ ...invoiceDraft, debtSettlementAmount: Number(event.target.value) })} className={inputClass()} /><span className="font-normal text-slate-500">الحد الأقصى: {formatMoney(invoiceSettlementMaximum)} شيكل</span></label>}
            </div>
          </div>
          <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50 p-3 sm:col-span-2 lg:col-span-3">
            <div>
              <h3 className="text-sm font-bold text-violet-950">خصم مستحقاتك من السولار على هذه الفاتورة (اختياري)</h3>
              <p className="mt-1 text-xs leading-5 text-violet-900">
                إذا كان هذا نفس الشخص الذي عليه لك قيمة سولار مستهلك، أدخل المبلغ لخصمه من الفاتورة. يوزّع الخصم تلقائياً على أقدم حركات السولار. المتاح لك عنده: {formatMoney(availableReceivableForSupplier(invoiceDraft.supplier, invoiceDraft.id))} شيكل.
              </p>
            </div>
            {invoiceReceivableSettlementMaximum > 0 ? <label className={labelClass()}>
              <span>المبلغ المستحق لك المراد خصمه (شيكل)</span>
              <input type="number" min="0" step="0.01" max={invoiceReceivableSettlementMaximum} value={invoiceDraft.receivableSettlementAmount || ""} onChange={event => setInvoiceDraft({ ...invoiceDraft, receivableSettlementAmount: Number(event.target.value) })} className={inputClass()} />
              <span className="font-normal text-slate-500">الحد الأقصى: {formatMoney(invoiceReceivableSettlementMaximum)} شيكل. اتركه فارغاً إن لم ترد المقاصة.</span>
            </label> : <p className="text-xs text-violet-800">لا توجد مستحقات سولار مفتوحة لك عند هذا المورّد، أو أكملت قيمتها مع هذه الفاتورة.</p>}
          </div>
          <label className={`${labelClass()} sm:col-span-2`}><span>صورة الفاتورة للأرشيف (اختياري)</span><input type="file" accept="image/*,.pdf" onChange={event => setInvoiceFile(event.target.files?.[0] ?? null)} className={`${inputClass()} file:ml-3 file:rounded-md file:border-0 file:bg-cyan-50 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-cyan-900`} /><span className="font-normal text-slate-500">{invoiceFile ? invoiceFile.name : invoiceDraft.id && data.invoices.find(item => item.id === invoiceDraft.id)?.archiveFileName ? `الملف الحالي: ${data.invoices.find(item => item.id === invoiceDraft.id)?.archiveFileName} (اختر ملفاً لاستبداله)` : "يمكنك رفع صورة أو PDF لعرضها لاحقاً من الأرشيف."}</span></label>
        </div>
        <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => setInvoiceDraft(null)} className="rounded-xl border px-4 py-2.5 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy} className="rounded-xl bg-cyan-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-900 disabled:opacity-50">{busy ? "جارٍ الحفظ..." : "حفظ الفاتورة"}</button></div>
      </form></div>}

      {creditDraft && <div role="dialog" aria-modal="true" aria-labelledby="fuel-credit-title" className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"><form onSubmit={event => void submitCreditReceipt(event)} className="my-4 w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-center justify-between gap-3"><div><h2 id="fuel-credit-title" className="text-lg font-bold">{creditDraft.id ? "تعديل المسحوب الآجل" : "تسجيل مسحوب آجل بدون فاتورة"}</h2><p className="mt-1 text-xs text-slate-500">يسجل الحركة كدين على الشخص، ويمكن إدخال الكمية للمخزون أو تسجيلها للاستهلاك المباشر. راجع البيانات وعدّلها قبل الحفظ.</p></div><button type="button" onClick={() => setCreditDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass()}><span>اسم الشخص / المورّد</span><input required value={creditDraft.supplier} onChange={event => setCreditDraft({ ...creditDraft, supplier: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>تاريخ السحب</span><input required type="date" value={creditDraft.date} onChange={event => setCreditDraft({ ...creditDraft, date: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>نوع المحروق</span><select value={creditDraft.fuelType} onChange={event => setCreditDraft({ ...creditDraft, fuelType: event.target.value as FuelType })} className={inputClass()}>{FUEL_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
          <label className={labelClass()}><span>اسم الصنف</span><input required value={creditDraft.product} onChange={event => setCreditDraft({ ...creditDraft, product: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>الكمية (لتر)</span><input required type="number" min="0.01" step="0.01" value={creditDraft.quantity || ""} onChange={event => setCreditDraft({ ...creditDraft, quantity: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={labelClass()}><span>سعر اللتر (شيكل)</span><input required type="number" min="0.01" step="0.01" value={creditDraft.unitPrice || ""} onChange={event => setCreditDraft({ ...creditDraft, unitPrice: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={`${labelClass()} sm:col-span-2`}><span>طريقة تسجيل الكمية</span><select value={creditDraft.includeInStock ? "stock" : "direct"} onChange={event => setCreditDraft({ ...creditDraft, includeInStock: event.target.value === "stock" })} className={inputClass()}><option value="stock">إضافتها للمخزون ثم تسجيل الصرف منه لاحقاً</option><option value="direct">استهلاك مباشر؛ لا تغيّر رصيد المخزون</option></select></label>
          <label className={`${labelClass()} sm:col-span-2`}><span>ملاحظات (اختياري)</span><input value={creditDraft.notes} onChange={event => setCreditDraft({ ...creditDraft, notes: event.target.value })} className={inputClass()} /></label>
        </div>
        <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">قيمة الدين بالشيكل: <strong>{formatMoney(Math.round(Number(creditDraft.quantity || 0) * Number(creditDraft.unitPrice || 0) * 100) / 100)}</strong></div>
        <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => setCreditDraft(null)} className="rounded-xl border px-4 py-2.5 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy} className="rounded-xl bg-cyan-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-900 disabled:opacity-50">{busy ? "جارٍ الحفظ..." : creditDraft.id ? "حفظ التعديلات" : "حفظ الدين"}</button></div>
      </form></div>}

      {debtPaymentDraft && <div role="dialog" aria-modal="true" aria-labelledby="fuel-debt-payment-title" className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"><form onSubmit={event => void submitDebtPayment(event)} className="my-4 w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-center justify-between gap-3"><div><h2 id="fuel-debt-payment-title" className="text-lg font-bold">{debtPaymentDraft.id ? "تعديل التسديد" : "تسجيل تسديد"}</h2><p className="mt-1 text-xs text-slate-500">{creditReceiptsById.get(debtPaymentDraft.receiptId)?.supplier ?? "الدين"} · المتبقي {formatMoney((unpaidByReceipt.get(debtPaymentDraft.receiptId) ?? 0) + (debtPaymentDraft.id ? (data.debtPayments ?? []).find(item => item.id === debtPaymentDraft.id)?.amount ?? 0 : 0))}</p></div><button type="button" onClick={() => setDebtPaymentDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        <label className={labelClass()}><span>تاريخ التسديد</span><input required type="date" value={debtPaymentDraft.date} onChange={event => setDebtPaymentDraft({ ...debtPaymentDraft, date: event.target.value })} className={inputClass()} /></label>
        <label className={labelClass()}><span>طريقة التسديد</span><select value={debtPaymentDraft.method} onChange={event => setDebtPaymentDraft({ ...debtPaymentDraft, method: event.target.value as "cash" | "fuel" })} className={inputClass()}><option value="cash">نقداً</option><option value="fuel">سولار من المخزون</option></select></label>
        {debtPaymentDraft.method === "cash" ? <label className={labelClass()}><span>المبلغ المسدد</span><input required type="number" min="0.01" step="0.01" max={(unpaidByReceipt.get(debtPaymentDraft.receiptId) ?? 0) + (debtPaymentDraft.id ? (data.debtPayments ?? []).find(item => item.id === debtPaymentDraft.id)?.amount ?? 0 : 0)} value={debtPaymentDraft.amount || ""} onChange={event => setDebtPaymentDraft({ ...debtPaymentDraft, amount: Number(event.target.value) })} className={inputClass()} /></label> : <>
          <label className={labelClass()}><span>مصدر السولار المراد تسليمه</span><select required value={debtPaymentDraft.stockSource ?? ""} onChange={event => setDebtPaymentDraft({ ...debtPaymentDraft, stockSource: event.target.value })} className={inputClass()}><option value="">اختر مصدراً من المخزون</option>{availableStockSources.map(source => <option key={source.value} value={source.value}>{fuelLabel(source.fuelType)} · {source.product} · {source.supplier} · المتاح {formatQuantity(source.available)} لتر</option>)}</select></label>
          {availableStockSources.length === 0 && <p className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">لا يوجد رصيد متاح من المحروقات. سجّل الوارد أولاً أو اختر التسديد النقدي.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass()}><span>الكمية المسددة (لتر)</span><input required type="number" min="0.01" step="0.01" value={debtPaymentDraft.quantity || ""} onChange={event => setDebtPaymentDraft({ ...debtPaymentDraft, quantity: Number(event.target.value) })} className={inputClass()} /></label>
            <label className={labelClass()}><span>قيمة اللتر المتفق عليها (شيكل)</span><input required type="number" min="0.01" step="0.01" value={debtPaymentDraft.unitPrice || ""} onChange={event => setDebtPaymentDraft({ ...debtPaymentDraft, unitPrice: Number(event.target.value) })} className={inputClass()} /></label>
          </div>
          <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">قيمة تسديد السولار: <strong>{formatMoney(Math.round(Number(debtPaymentDraft.quantity || 0) * Number(debtPaymentDraft.unitPrice || 0) * 100) / 100)}</strong></div>
        </>}
        <label className={labelClass()}><span>ملاحظات (اختياري)</span><input value={debtPaymentDraft.notes} onChange={event => setDebtPaymentDraft({ ...debtPaymentDraft, notes: event.target.value })} className={inputClass()} /></label>
        <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => setDebtPaymentDraft(null)} className="rounded-xl border px-4 py-2.5 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy || (debtPaymentDraft.method === "fuel" && availableStockSources.length === 0)} className="rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">{busy ? "جارٍ الحفظ..." : debtPaymentDraft.id ? "حفظ التعديلات" : "حفظ التسديد"}</button></div>
      </form></div>}

      {heldBalanceDraft && <div role="dialog" aria-modal="true" aria-labelledby="fuel-held-balance-title" className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"><form onSubmit={event => void submitHeldBalance(event)} className="my-4 w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-center justify-between gap-3"><div><h2 id="fuel-held-balance-title" className="text-lg font-bold">{heldBalanceDraft.id ? "تعديل رصيد السولار المحفوظ" : "تسجيل سولار أمانة عند شخص"}</h2><p className="mt-1 text-xs text-slate-500">اربط الكمية بفاتورة الوارد لتُحجز من رصيدها. لا يتغير أي دين إلا إذا اخترت ربطها بدين.</p></div><button type="button" onClick={() => setHeldBalanceDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={`${labelClass()} sm:col-span-2`}><span>الشخص الذي لديه الأمانة</span><input required value={heldBalanceDraft.heldAt} onChange={event => setHeldBalanceDraft({ ...heldBalanceDraft, heldAt: event.target.value })} placeholder="اسم الشخص أو موقع التخزين" className={inputClass()} /></label>
          <label className={`${labelClass()} sm:col-span-2`}><span>ربط بدين سابق (اختياري)</span><select disabled={Boolean(heldBalanceDraft.id && data.withdrawals.some(item => item.heldFuelBalanceId === heldBalanceDraft.id))} value={heldBalanceDraft.receiptId ?? ""} onChange={event => {
            const receipt = creditReceiptsById.get(event.target.value)
            setHeldBalanceDraft({ ...heldBalanceDraft, receiptId: receipt?.id, ...(!heldBalanceDraft.sourceInvoiceId && receipt ? { fuelType: receipt.fuelType, product: receipt.product, unitPrice: receipt.unitPrice } : {}), ...(receipt && data.invoices.find(invoice => invoice.id === heldBalanceDraft.sourceInvoiceId)?.fuelType !== receipt.fuelType ? { sourceInvoiceId: undefined } : {}) })
          }} className={inputClass()}><option value="">بدون دين — أمانة من مخزون الفاتورة</option>{creditReceipts.map(receipt => <option key={receipt.id} value={receipt.id}>{receipt.supplier} · الدين المتبقي {formatMoney(unpaidByReceipt.get(receipt.id) ?? 0)} شيكل</option>)}</select><span className="font-normal text-slate-500">اتركه بدون اختيار في حالتك؛ لأن الدين سُدد من الـ150 لتر.</span></label>
          <label className={`${labelClass()} sm:col-span-2`}><span>فاتورة الوارد التي أُخذ منها السولار</span><select disabled={Boolean(heldBalanceDraft.id && data.withdrawals.some(item => item.heldFuelBalanceId === heldBalanceDraft.id))} value={heldBalanceDraft.sourceInvoiceId ?? ""} onChange={event => {
            const invoice = data.invoices.find(item => item.id === event.target.value)
            setHeldBalanceDraft({
              ...heldBalanceDraft,
              sourceInvoiceId: invoice?.id,
              fuelType: invoice?.fuelType ?? heldBalanceDraft.fuelType,
              product: invoice?.product ?? heldBalanceDraft.product,
              unitPrice: invoice?.unitPrice ?? heldBalanceDraft.unitPrice,
              quantity: invoice
                ? heldBalanceDraft.quantity > 0
                  ? Math.min(heldBalanceDraft.quantity, remainingFor(invoice, data.withdrawals, heldFuelBalances) + (invoice.id === editedHeldBalance?.sourceInvoiceId ? editedHeldBalance.quantity : 0))
                  : remainingFor(invoice, data.withdrawals, heldFuelBalances) + (invoice.id === editedHeldBalance?.sourceInvoiceId ? editedHeldBalance.quantity : 0)
                : heldBalanceDraft.quantity,
            })
          }} required={!heldBalanceDraft.id || Boolean(heldBalanceDraft.sourceInvoiceId)} className={inputClass()}><option value="">اختر فاتورة الوارد</option>{data.invoices.filter(invoice => invoice.fuelType === heldBalanceDraft.fuelType && (invoice.id === heldBalanceDraft.sourceInvoiceId || remainingFor(invoice, data.withdrawals, heldFuelBalances) + (invoice.id === editedHeldBalance?.sourceInvoiceId ? editedHeldBalance.quantity : 0) > 0)).map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.invoiceNumber} · {invoice.supplier} · المتاح {formatQuantity(remainingFor(invoice, data.withdrawals, heldFuelBalances) + (invoice.id === editedHeldBalance?.sourceInvoiceId ? editedHeldBalance.quantity : 0))} لتر</option>)}</select><span className="font-normal text-slate-500">تُحجز الكمية من رصيد الفاتورة ولا تُضاف للمخزون مرة ثانية.</span></label>
          <label className={labelClass()}><span>تاريخ التعبئة / الحفظ</span><input required type="date" value={heldBalanceDraft.date} onChange={event => setHeldBalanceDraft({ ...heldBalanceDraft, date: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>نوع المحروق</span><select disabled={Boolean(heldBalanceDraft.id && data.withdrawals.some(item => item.heldFuelBalanceId === heldBalanceDraft.id))} value={heldBalanceDraft.fuelType} onChange={event => {
            const fuelType = event.target.value as FuelType
            setHeldBalanceDraft({ ...heldBalanceDraft, fuelType, ...(data.invoices.find(invoice => invoice.id === heldBalanceDraft.sourceInvoiceId)?.fuelType !== fuelType ? { sourceInvoiceId: undefined } : {}) })
          }} className={inputClass()}>{FUEL_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
          <label className={labelClass()}><span>الصنف / مكانه</span><input required value={heldBalanceDraft.product} onChange={event => setHeldBalanceDraft({ ...heldBalanceDraft, product: event.target.value })} placeholder="مثال: سولار في ماتور المورّد" className={inputClass()} /></label>
          <label className={labelClass()}><span>الكمية المحفوظة (لتر)</span><input required type="number" min="0.01" step="0.01" value={heldBalanceDraft.quantity || ""} onChange={event => setHeldBalanceDraft({ ...heldBalanceDraft, quantity: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={labelClass()}><span>سعر اللتر المتفق عليه (شيكل)</span><input required disabled={Boolean(heldBalanceDraft.id && data.withdrawals.some(item => item.heldFuelBalanceId === heldBalanceDraft.id))} type="number" min="0.01" step="0.01" value={heldBalanceDraft.unitPrice || ""} onChange={event => setHeldBalanceDraft({ ...heldBalanceDraft, unitPrice: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={`${labelClass()} sm:col-span-2`}><span>ملاحظات (اختياري)</span><input value={heldBalanceDraft.notes} onChange={event => setHeldBalanceDraft({ ...heldBalanceDraft, notes: event.target.value })} className={inputClass()} /></label>
        </div>
        <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">القيمة التقريبية للكمية: <strong>{formatMoney(Math.round(Number(heldBalanceDraft.quantity || 0) * Number(heldBalanceDraft.unitPrice || 0) * 100) / 100)} شيكل</strong> · تُحجز اللترات من الفاتورة الآن، وينقص رصيد الأمانة مع كل استهلاك. الدين لا يتغير إلا عند اختيار ربطه بدين.</div>
        <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => setHeldBalanceDraft(null)} className="rounded-xl border px-4 py-2.5 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy} className="rounded-xl bg-amber-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-50">{busy ? "جارٍ الحفظ..." : heldBalanceDraft.id ? "حفظ التعديل" : "حفظ الرصيد عنده"}</button></div>
      </form></div>}

      {heldFuelUsageDraft && (() => {
        const balance = heldFuelBalancesById.get(heldFuelUsageDraft.balanceId)
        const otherWithdrawals = data.withdrawals.filter(item => item.id !== heldFuelUsageDraft.id)
        const receipt = balance?.receiptId ? creditReceiptsById.get(balance.receiptId) : undefined
        const quantity = Number(heldFuelUsageDraft.quantity || 0)
        const value = balance ? Math.round(quantity * balance.unitPrice * 100) / 100 : 0
        const debtRemaining = receipt ? unpaidForReceipt(receipt, debtPayments, otherWithdrawals) : 0
        const debtPart = Math.min(value, debtRemaining)
        const receivablePart = Math.round((value - debtPart) * 100) / 100
        const available = balance ? heldBalanceRemaining(balance, otherWithdrawals) : 0
        return <div role="dialog" aria-modal="true" aria-labelledby="fuel-held-usage-title" className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"><form onSubmit={event => void submitHeldFuelUsage(event)} className="my-4 w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
          <div className="flex items-center justify-between gap-3"><div><h2 id="fuel-held-usage-title" className="text-lg font-bold">{heldFuelUsageDraft.id ? "تعديل استهلاك الرصيد" : "تسجيل استهلاك من الرصيد عنده"}</h2><p className="mt-1 text-xs text-slate-500">{balance ? heldBalancePerson(balance) : "الشخص"} · المتبقي في الرصيد {formatQuantity(available)} لتر</p></div><button type="button" onClick={() => setHeldFuelUsageDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
          {heldFuelUsageDraft.id && <label className={labelClass()}><span>الشخص / الرصيد</span><select required value={heldFuelUsageDraft.balanceId} onChange={event => setHeldFuelUsageDraft({ ...heldFuelUsageDraft, balanceId: event.target.value })} className={inputClass()}>{heldFuelBalances.map(item => <option key={item.id} value={item.id}>{heldBalancePerson(item)} · {item.product}</option>)}</select></label>}
          <label className={labelClass()}><span>تاريخ الاستهلاك</span><input required type="date" value={heldFuelUsageDraft.date} onChange={event => setHeldFuelUsageDraft({ ...heldFuelUsageDraft, date: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>الكمية المستهلكة (لتر)</span><input required type="number" min="0.01" step="0.01" max={available} value={heldFuelUsageDraft.quantity || ""} onChange={event => setHeldFuelUsageDraft({ ...heldFuelUsageDraft, quantity: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={labelClass()}><span>ملاحظات (اختياري)</span><input value={heldFuelUsageDraft.notes} onChange={event => setHeldFuelUsageDraft({ ...heldFuelUsageDraft, notes: event.target.value })} className={inputClass()} /></label>
          <div className="space-y-1 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950"><div>قيمة الاستهلاك: <strong>{formatMoney(value)} شيكل</strong></div><div>يُخصم من دينك له: <strong>{formatMoney(debtPart)} شيكل</strong></div>{receivablePart > 0 && <div>الزيادة تصبح ديناً لك عليه: <strong>{formatMoney(receivablePart)} شيكل</strong></div>}</div>
          <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => setHeldFuelUsageDraft(null)} className="rounded-xl border px-4 py-2.5 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy} className="rounded-xl bg-cyan-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-900 disabled:opacity-50">{busy ? "جارٍ الحفظ..." : heldFuelUsageDraft.id ? "حفظ التعديل" : "حفظ الاستهلاك"}</button></div>
        </form></div>
      })()}

      {withdrawalDraft && <div role="dialog" aria-modal="true" aria-labelledby="fuel-withdrawal-title" className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 sm:items-center"><form onSubmit={event => void submitWithdrawal(event)} className="my-4 w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-center justify-between gap-3"><div><h2 id="fuel-withdrawal-title" className="text-lg font-bold">{withdrawalDraft.id ? "تعديل سجل المسحوب" : "تسجيل مسحوب"}</h2><p className="mt-1 text-xs text-slate-500">اختر فاتورة الوارد التي صُرف منها المحروق؛ الكمية لن تتجاوز المتبقي.</p></div><button type="button" onClick={() => setWithdrawalDraft(null)} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={`${labelClass()} sm:col-span-2`}><span>مصدر المحروق</span><select required value={withdrawalDraft.creditReceiptId ? `credit:${withdrawalDraft.creditReceiptId}` : withdrawalDraft.invoiceId ? `invoice:${withdrawalDraft.invoiceId}` : ""} onChange={event => { const [kind, id] = event.target.value.split(":"); setWithdrawalDraft({ ...withdrawalDraft, invoiceId: kind === "invoice" ? id : "", creditReceiptId: kind === "credit" ? id : undefined }) }} className={inputClass()}><option value="">اختر فاتورة أو مسحوباً آجلاً</option>{data.invoices.filter(invoice => invoice.id === withdrawalDraft.invoiceId || remainingFor(invoice, data.withdrawals, heldFuelBalances) > 0).map(invoice => <option key={`invoice:${invoice.id}`} value={`invoice:${invoice.id}`}>{invoice.invoiceNumber} · {invoice.supplier} · {invoice.product} · المتبقي {formatQuantity(remainingFor(invoice, data.withdrawals, heldFuelBalances))} لتر</option>)}{creditReceipts.filter(receipt => receipt.includeInStock && (receipt.id === withdrawalDraft.creditReceiptId || remainingForCredit(receipt, data.withdrawals) > 0)).map(receipt => <option key={`credit:${receipt.id}`} value={`credit:${receipt.id}`}>دين بدون فاتورة · {receipt.supplier} · {receipt.product} · المتبقي {formatQuantity(remainingForCredit(receipt, data.withdrawals))} لتر</option>)}</select></label>
          {(withdrawalDraft.invoiceId || withdrawalDraft.creditReceiptId) && <div className="sm:col-span-2 rounded-xl bg-cyan-50 px-3 py-2 text-xs text-cyan-950">الرصيد المتاح: <strong>{formatQuantity(withdrawalDraft.invoiceId ? Math.max(0, (data.invoices.find(invoice => invoice.id === withdrawalDraft.invoiceId)?.quantity ?? 0) - data.withdrawals.filter(item => item.invoiceId === withdrawalDraft.invoiceId && item.id !== withdrawalDraft.id).reduce((sum, item) => sum + item.quantity, 0)) : Math.max(0, (creditReceiptsById.get(withdrawalDraft.creditReceiptId ?? "")?.quantity ?? 0) - data.withdrawals.filter(item => item.creditReceiptId === withdrawalDraft.creditReceiptId && item.id !== withdrawalDraft.id).reduce((sum, item) => sum + item.quantity, 0)))} لتر</strong></div>}
          <label className={labelClass()}><span>تاريخ السحب</span><input required type="date" value={withdrawalDraft.date} onChange={event => setWithdrawalDraft({ ...withdrawalDraft, date: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>الكمية المسحوبة (لتر)</span><input required type="number" min="0.01" step="0.01" value={withdrawalDraft.quantity || ""} onChange={event => setWithdrawalDraft({ ...withdrawalDraft, quantity: Number(event.target.value) })} className={inputClass()} /></label>
          <label className={labelClass()}><span>من قام بالسحب</span><input required value={withdrawalDraft.withdrawnBy} onChange={event => setWithdrawalDraft({ ...withdrawalDraft, withdrawnBy: event.target.value })} className={inputClass()} /></label>
          <label className={labelClass()}><span>لصالح من</span><input required value={withdrawalDraft.beneficiary} onChange={event => setWithdrawalDraft({ ...withdrawalDraft, beneficiary: event.target.value })} className={inputClass()} /></label>
          <label className={`${labelClass()} sm:col-span-2`}><span>وجهة الاستخدام</span><input required value={withdrawalDraft.purpose} onChange={event => setWithdrawalDraft({ ...withdrawalDraft, purpose: event.target.value })} placeholder="مثال: موتور السوبر" className={inputClass()} /></label>
        </div>
        <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => setWithdrawalDraft(null)} className="rounded-xl border px-4 py-2.5 text-sm font-semibold hover:bg-slate-50">إلغاء</button><button type="submit" disabled={busy} className="rounded-xl bg-cyan-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-900 disabled:opacity-50">{busy ? "جارٍ الحفظ..." : "حفظ المسحوب"}</button></div>
      </form></div>}

      {archiveView && <div role="dialog" aria-modal="true" aria-label="الفاتورة المؤرشفة" className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/70 p-3 sm:p-8"><div className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"><div className="flex items-center justify-between gap-3 border-b px-4 py-3"><div className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-violet-700" /><span className="truncate text-sm font-semibold">{archiveView.name}</span></div><button type="button" onClick={() => setArchiveView(null)} aria-label="إغلاق الفاتورة المؤرشفة" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>{archiveView.url.startsWith("data:application/pdf") || archiveView.name.toLocaleLowerCase("en").endsWith(".pdf") ? <iframe title={archiveView.name} src={archiveView.url} className="min-h-[65vh] flex-1" /> : <div className="overflow-auto bg-slate-100 p-3 text-center"><img src={archiveView.url} alt={archiveView.name} className="mx-auto max-h-[75vh] max-w-full object-contain" /></div>}</div></div>}
    </main>
  )
}
