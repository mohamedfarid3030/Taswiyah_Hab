import { centralStorageEnabled, centralStorageGet, centralStorageSet } from "./central-storage"

export type PartyKind = "customer" | "supplier" | "account"
export type AccountType = "asset" | "liability" | "equity" | "income" | "expense"
export type BalanceSide = "debit" | "credit"
export type AccountCurrency = "ILS" | "USD" | "EUR" | "JOD"
export type SalesPriceTier = "price1" | "price2" | "price3" | "price4" | "price5"
export type AccountSalesTier = SalesPriceTier | "offer"
export type AccountStatus = "active" | "suspended" | "collection"
export type TradingAccountLine = "sales" | "purchases" | "allowed_discount" | "earned_discount" | "sales_returns" | "purchase_returns" | "sales_agent_commission" | "purchase_agent_commission"

export type AccountDetails = {
  englishName: string
  street: string
  cityCountry: string
  email: string
  website: string
  workPhone: string
  fax: string
  mobilePhone: string
  homePhone: string
  managerName: string
  licensedOperatorNumber: string
  withholdingTaxRate: number
  taxFileNumber: string
  taxAuthorityOffice: string
  vatSubject: boolean
  vatRate: number
  salesPriceTier: AccountSalesTier
  fallbackSalesPriceTier: SalesPriceTier
  commercialDiscount: number
  currency: AccountCurrency
  exchangeRate: number
  creditLimit?: number
  creditPeriodDays?: number
  status?: AccountStatus
  parentAccountId?: string
  defaultCostCenter?: string
  tradingAccountLine?: TradingAccountLine | null
}

export type PartyAccount = {
  id: string
  number: string
  name: string
  phone: string
  openingBalance: number
  openingSide: BalanceSide
  createdAt: string
}

export type LedgerAccount = PartyAccount & {
  type: AccountType
  details?: AccountDetails
}

export type AccountingData = {
  customers: PartyAccount[]
  suppliers: PartyAccount[]
  accounts: LedgerAccount[]
  movements: AccountingMovement[]
}

export type DirectoryCustomer = PartyAccount & {
  source: "existing" | "manual"
}

export type AccountingDirectory = {
  data: AccountingData
  customers: DirectoryCustomer[]
}

export type CashboxLedgerEntry = {
  id: string
  boxId: string
  date: string
  person: string
  debit: number
  credit: number
  note: string
  createdAt: string
  counterpartyKind?: PartyKind
  counterpartyId?: string
  counterpartyNumber?: string
  movementId?: string
}

export type CashboxLedgerData = {
  boxes: Array<{ id: string; number: string; name: string; openingBalance: number; balanceAdjustment?: number }>
  entries: CashboxLedgerEntry[]
}

export type JournalAccountLine = {
  accountKind: PartyKind | "cashbox"
  accountId: string
  accountNumber: string
  accountName: string
  debit: number
  credit: number
}

export type AccountingMovement = {
  id: string
  date: string
  type: "invoice" | "receipt" | "payment" | "journal"
  reference: string
  description: string
  partyKind: "customer" | "supplier"
  partyId: string
  partyNumber: string
  partyName: string
  amount: number
  lines: JournalAccountLine[]
  createdAt: string
}

export const EMPTY_ACCOUNTING_DATA: AccountingData = {
  customers: [],
  suppliers: [],
  accounts: [],
  movements: [],
}

export function normalizeAccountingUsername(username: string) {
  return username.normalize("NFKC").trim().toLocaleLowerCase("en-US")
}

export function accountingStorageKey(username: string) {
  return `accounting_master:${normalizeAccountingUsername(username)}`
}

export function cashboxStorageKey(username: string) {
  return `cashbox_finance:${normalizeAccountingUsername(username)}`
}

export function importedCustomersStorageKey(username: string) {
  return `customer_balances_dataset:${normalizeAccountingUsername(username)}`
}

async function getStored<T>(key: string): Promise<T | null> {
  if (centralStorageEnabled) return await centralStorageGet<T>(key) ?? null
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T : null
  } catch (error) {
    throw new Error(`تعذرت قراءة البيانات المحلية «${key}».`, { cause: error })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function validPartyAccount(value: unknown): value is PartyAccount {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.number === "string"
    && typeof value.name === "string"
    && typeof value.phone === "string"
    && typeof value.openingBalance === "number"
    && (value.openingSide === "debit" || value.openingSide === "credit")
    && typeof value.createdAt === "string"
}

function validLedgerAccount(value: unknown): value is LedgerAccount {
  if (!isRecord(value)) return false
  const type = value.type
  const detailsValue = value.details
  if (!(type === "asset" || type === "liability" || type === "equity" || type === "income" || type === "expense")
    || !validPartyAccount(value)) return false
  if (detailsValue === undefined) return true
  if (!isRecord(detailsValue)) return false
  const details = detailsValue
  const tradingAccountLine = details.tradingAccountLine
  if (tradingAccountLine !== undefined && tradingAccountLine !== null
    && tradingAccountLine !== "sales" && tradingAccountLine !== "purchases"
    && tradingAccountLine !== "allowed_discount" && tradingAccountLine !== "earned_discount"
    && tradingAccountLine !== "sales_returns" && tradingAccountLine !== "purchase_returns"
    && tradingAccountLine !== "sales_agent_commission" && tradingAccountLine !== "purchase_agent_commission") return false
  const textFields: Array<keyof AccountDetails> = [
    "englishName", "street", "cityCountry", "email", "website", "workPhone", "fax", "mobilePhone",
    "homePhone", "managerName", "licensedOperatorNumber", "taxFileNumber", "taxAuthorityOffice",
  ]
  if (textFields.some(field => typeof details[field] !== "string")) return false
  return typeof details.withholdingTaxRate === "number"
    && Number.isFinite(details.withholdingTaxRate)
    && typeof details.vatSubject === "boolean"
    && typeof details.vatRate === "number"
    && Number.isFinite(details.vatRate)
    && (details.salesPriceTier === "price1" || details.salesPriceTier === "price2" || details.salesPriceTier === "price3"
      || details.salesPriceTier === "price4" || details.salesPriceTier === "price5" || details.salesPriceTier === "offer")
    && (details.fallbackSalesPriceTier === "price1" || details.fallbackSalesPriceTier === "price2"
      || details.fallbackSalesPriceTier === "price3" || details.fallbackSalesPriceTier === "price4"
      || details.fallbackSalesPriceTier === "price5")
    && typeof details.commercialDiscount === "number"
    && Number.isFinite(details.commercialDiscount)
    && (details.currency === "ILS" || details.currency === "USD" || details.currency === "EUR" || details.currency === "JOD")
    && typeof details.exchangeRate === "number"
    && Number.isFinite(details.exchangeRate)
    && details.exchangeRate > 0
    && (details.creditLimit === undefined || (typeof details.creditLimit === "number" && Number.isFinite(details.creditLimit) && details.creditLimit >= 0))
    && (details.creditPeriodDays === undefined || (typeof details.creditPeriodDays === "number" && Number.isInteger(details.creditPeriodDays) && details.creditPeriodDays >= 0))
    && (details.status === undefined || details.status === "active" || details.status === "suspended" || details.status === "collection")
    && (details.parentAccountId === undefined || typeof details.parentAccountId === "string")
    && (details.defaultCostCenter === undefined || typeof details.defaultCostCenter === "string")
}

function isAccountingMovement(value: unknown): value is AccountingMovement {
  if (!isRecord(value)
    || typeof value.id !== "string"
    || typeof value.date !== "string"
    || (value.type !== "invoice" && value.type !== "receipt" && value.type !== "payment" && value.type !== "journal")
    || typeof value.reference !== "string"
    || typeof value.description !== "string"
    || (value.partyKind !== "customer" && value.partyKind !== "supplier")
    || typeof value.partyId !== "string"
    || typeof value.partyNumber !== "string"
    || typeof value.partyName !== "string"
    || typeof value.amount !== "number"
    || !Number.isFinite(value.amount)
    || typeof value.createdAt !== "string"
    || !Array.isArray(value.lines)) return false
  let debit = 0
  let credit = 0
  for (const line of value.lines) {
    if (!isRecord(line)
      || (line.accountKind !== "customer" && line.accountKind !== "supplier" && line.accountKind !== "account" && line.accountKind !== "cashbox")
      || typeof line.accountId !== "string"
      || typeof line.accountNumber !== "string"
      || typeof line.accountName !== "string"
      || typeof line.debit !== "number"
      || !Number.isFinite(line.debit)
      || line.debit < 0
      || typeof line.credit !== "number"
      || !Number.isFinite(line.credit)
      || line.credit < 0
      || (line.debit > 0 && line.credit > 0)
      || (line.debit === 0 && line.credit === 0)) return false
    debit += line.debit
    credit += line.credit
  }
  return value.lines.length >= 2
    && Math.abs(debit - credit) < 0.005
    && Math.abs(debit - value.amount) < 0.005
}

function readAccounts(value: unknown): AccountingData {
  if (value === null) return EMPTY_ACCOUNTING_DATA
  if (!isRecord(value) || !Array.isArray(value.customers) || !Array.isArray(value.suppliers) || !Array.isArray(value.accounts)) {
    throw new Error("بيانات دليل الحسابات غير صالحة.")
  }
  const customers = value.customers.filter(validPartyAccount)
  const suppliers = value.suppliers.filter(validPartyAccount)
  const accounts = value.accounts.filter(validLedgerAccount)
  if (customers.length !== value.customers.length || suppliers.length !== value.suppliers.length || accounts.length !== value.accounts.length) {
    throw new Error("تحتوي بيانات دليل الحسابات على سجل غير صالح.")
  }
  const movements = value.movements === undefined ? [] : value.movements
  if (!Array.isArray(movements) || movements.some(movement => !isAccountingMovement(movement))) {
    throw new Error("تحتوي بيانات دليل الحسابات على حركة مالية غير صالحة.")
  }
  return { customers, suppliers, accounts, movements }
}

export async function loadAccountingDirectory(username: string): Promise<AccountingDirectory> {
  const [storedAccounting, storedCustomers] = await Promise.all([
    getStored<unknown>(accountingStorageKey(username)),
    getStored<unknown>(importedCustomersStorageKey(username)),
  ])
  const data = readAccounts(storedAccounting)
  if (storedCustomers !== null && (!isRecord(storedCustomers) || !Array.isArray(storedCustomers.records))) {
    throw new Error("بيانات أرصدة الزبائن المحفوظة غير صالحة.")
  }
  const records = isRecord(storedCustomers) && Array.isArray(storedCustomers.records)
    ? storedCustomers.records
    : []
  const imported = records.flatMap((record): DirectoryCustomer[] => {
    if (!isRecord(record) || typeof record.customerNumber !== "string" || typeof record.name !== "string") return []
    const number = record.customerNumber.trim()
    const name = record.name.trim()
    if (!number || !name) return []
    return [{
      id: `imported:${number}`,
      number,
      name,
      phone: typeof record.phone === "string" ? record.phone : "",
      openingBalance: typeof record.balance === "number" && Number.isFinite(record.balance) ? Math.abs(record.balance) : 0,
      openingSide: record.balanceDirection === "payable" ? "credit" : "debit",
      createdAt: "",
      source: "existing",
    }]
  })
  const manualByNumber = new Map(data.customers.map(customer => [customer.number, customer]))
  const customers = new Map<string, DirectoryCustomer>()
  for (const customer of imported) {
    const manual = manualByNumber.get(customer.number)
    customers.set(customer.number, manual ? { ...manual, source: "manual" } : customer)
  }
  for (const customer of data.customers) {
    if (!customers.has(customer.number)) customers.set(customer.number, { ...customer, source: "manual" })
  }
  return { data, customers: [...customers.values()] }
}

export async function saveAccountingData(username: string, data: AccountingData) {
  const key = accountingStorageKey(username)
  if (centralStorageEnabled) {
    await centralStorageSet(key, data)
    return
  }
  localStorage.setItem(key, JSON.stringify(data))
}

export function nextAvailableNumber(numbers: string[], requested: string) {
  const used = new Set(numbers.map(number => Number(number)).filter(Number.isSafeInteger).map(String))
  const base = Number(requested)
  if (!Number.isSafeInteger(base) || base < 1) return null
  let candidate = base
  while (used.has(String(candidate))) {
    candidate += 1
    if (!Number.isSafeInteger(candidate)) return null
  }
  return String(candidate)
}
