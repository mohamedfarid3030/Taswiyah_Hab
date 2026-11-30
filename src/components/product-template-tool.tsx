"use client"

import { useEffect, useMemo, useState } from "react"
import * as XLSX from "xlsx"
import { Check, Download, FileSpreadsheet, Upload, X } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog"

const LOW_STOCK_THRESHOLD = 20
const PRODUCT_BATCH_SIZE = 100
const CATEGORY_REVIEW_PAGE_SIZE = 500
const PRODUCT_CATEGORY_STORAGE_KEY = "taswiyah-product-categories-v1"

type SourceColumns = {
  name: number
  quantity: number
  salePrice: number
  unit: number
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

type ExistingProductsFile = {
  name: string
  productNames: string[]
}

type ProductRow = {
  name: string
  quantity: number
  salePrice: number
  unit: string
  category?: string | null
}

type PriceUpdateMatch = {
  rowIndex: number
  productName: string
  oldPrice: number | null
  newPrice: number
}

type PriceUpdatePlan = {
  matches: PriceUpdateMatch[]
  ambiguousCount: number
  unmatchedProductCount: number
}

type PriceUpdatePlanState =
  | { status: "ready"; plan: PriceUpdatePlan }
  | { status: "error"; message: string }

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
      unit: findHeaderIndex(headers, ["الوحدة", "وحدة"]),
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

function parseExistingProductsFile(name: string, data: ArrayBuffer): ExistingProductsFile {
  const workbook = XLSX.read(data, { type: "array", cellDates: false })
  const productNameAliases = ["اسم المنتج", "اسم الصنف", "إسم الصنف", "الصنف"]
  for (const sheetName of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
      header: 1,
      defval: "",
      raw: true,
    })
    const headerRow = rows.findIndex(row =>
      findHeaderIndex(row.map(cellText), productNameAliases) >= 0
    )
    if (headerRow < 0) continue
    const nameColumn = findHeaderIndex(rows[headerRow].map(cellText), productNameAliases)
    const productNames = [...new Set(rows.slice(headerRow + 1)
      .map(row => cellText(row[nameColumn]))
      .filter(Boolean))]
    if (productNames.length === 0) {
      throw new Error(`لم أجد أسماء منتجات تحت عمود الاسم في شيت «${sheetName}». تأكد أن الملف يحتوي المنتجات الحالية وليس قالباً فارغاً.`)
    }
    if (productNames.length === 1 && normalizeProductName(productNames[0]) === normalizeProductName("منتج مثال")) {
      throw new Error("الملف يحتوي صف «منتج مثال» فقط، ويبدو أنه قالب فارغ وليس قائمة منتجات المتجر الحالية. نزّل قائمة المنتجات الفعلية من منصة اطلب وارفعها.")
    }
    return { name, productNames }
  }
  throw new Error("لم أجد عمود «اسم المنتج» أو «اسم الصنف» في ملف المنتجات الحالية.")
}

function parseTemplateStoreCategories(data: ArrayBuffer): string[] {
  const workbook = XLSX.read(data, { type: "array", cellDates: false })
  const table = readCategoryTable(
    workbook,
    ["تصنيفات المتجر"],
    ["رقم التصنيف"],
    ["اسم التصنيف"],
    ["نوع التصنيف"],
  )
  const categories = [...new Map(table.rows.slice(table.headerRow + 1)
    .map(row => cellText(row[table.nameColumn]))
    .filter(Boolean)
    .map(name => [normalizeHeader(name), name] as const)).values()]
  if (categories.length === 0) throw new Error("لا يحتوي شيت «تصنيفات المتجر» على تصنيفات.")
  return categories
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
    return [{
      name,
      quantity,
      salePrice,
      unit: source.columns.unit >= 0 ? cellText(row[source.columns.unit]) : "",
    }]
  }).sort((left, right) => {
    const leftInStock = left.quantity > 0
    const rightInStock = right.quantity > 0
    return Number(rightInStock) - Number(leftInStock)
  })
}

function buildTemplateWorkbook(
  template: TemplateFile,
  source: SourceFile,
  products: ProductRow[],
  allProducts: ProductRow[] = products,
  categoryNamesToEnsure: string[] = [],
  renamedCategoryMap: Map<string, string> = new Map(),
): ArrayBuffer {
  const workbook = XLSX.read(template.data, { type: "array", cellDates: false })
  const categoryIds = categoryIdsForProducts(workbook, allProducts, categoryNamesToEnsure, renamedCategoryMap)
  const columns = {
    name: findHeaderIndex(template.headers, ["اسم المنتج"]),
    description: findHeaderIndex(template.headers, ["الوصف"]),
    price: findHeaderIndex(template.headers, ["السعر"]),
    stock: findHeaderIndex(template.headers, ["المخزون"]),
    unit: findHeaderIndex(template.headers, ["الوحدة", "وحدة"]),
    category: findHeaderIndex(template.headers, ["رقم الفئة"]),
    storeCategory: findHeaderIndex(template.headers, ["رقم تصنيف المتجر"]),
  }
  if (columns.category < 0 || columns.storeCategory < 0) {
    throw new Error("قالب المنتجات يجب أن يحتوي على «رقم الفئة» و«رقم تصنيف المتجر».")
  }
  const unitsByKey = columns.unit >= 0 ? ensureUnitValues(workbook, allProducts) : new Map<string, string>()
  const rows = products.map(product => {
    const row: unknown[] = Array(template.headers.length).fill("")
    const categoryName = product.category ?? classifyProduct(product.name, product.unit)
    if (!categoryName) throw new Error(`يحتاج الصنف «${product.name}» إلى اختيار تصنيف قبل التنزيل.`)
    const categoryKey = normalizeHeader(categoryName)
    const categoryId = categoryIds.product.get(categoryKey)
    const storeCategoryId = categoryIds.store.get(categoryKey)
    if (categoryId == null || storeCategoryId == null) {
      throw new Error(`تعذر تحديد أرقام تصنيف الصنف «${product.name}».`)
    }
    row[columns.name] = product.name
    if (columns.description >= 0) row[columns.description] = ""
    row[columns.price] = product.salePrice
    row[columns.stock] = product.quantity
    if (columns.unit >= 0 && product.unit) {
      const unit = unitsByKey.get(normalizeHeader(product.unit))
      if (!unit) throw new Error(`تعذر إضافة وحدة الصنف «${product.unit}» إلى شيت الوحدات.`)
      row[columns.unit] = unit
    }
    row[columns.category] = categoryId
    row[columns.storeCategory] = storeCategoryId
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

function buildClassifiedStoreWorkbook(
  template: TemplateFile,
  products: ProductRow[],
  renamedCategoryMap: Map<string, string>,
): ArrayBuffer {
  if (products.length === 0) throw new Error("لا توجد منتجات مصنّفة للتنزيل.")

  const workbook = XLSX.read(template.data, { type: "array", cellDates: false })
  const storeCategories = readCategoryTable(
    workbook,
    ["تصنيفات المتجر"],
    ["رقم التصنيف"],
    ["اسم التصنيف"],
    ["نوع التصنيف"],
  )
  const storeCategoryIds = new Map<string, number>()
  const usedStoreIds = new Set<number>()
  for (const row of storeCategories.rows.slice(storeCategories.headerRow + 1)) {
    const name = cellText(row[storeCategories.nameColumn])
    if (!name) continue
    const id = numericValue(row[storeCategories.idColumn])
    if (id == null || !Number.isInteger(id) || id < 0) {
      throw new Error(`يوجد رقم تصنيف متجر غير صالح للاسم «${name}».`)
    }
    if (usedStoreIds.has(id)) throw new Error(`رقم تصنيف المتجر ${id} مكرر.`)
    usedStoreIds.add(id)
    const key = normalizeHeader(name)
    if (storeCategoryIds.has(key)) throw new Error(`اسم تصنيف المتجر «${name}» مكرر.`)
    storeCategoryIds.set(key, id)
  }

  const productCategoryColumn = findHeaderIndex(template.headers, ["رقم الفئة"])
  const storeCategoryColumn = findHeaderIndex(template.headers, ["رقم تصنيف المتجر"])
  const nameColumn = findHeaderIndex(template.headers, ["اسم المنتج"])
  const priceColumn = findHeaderIndex(template.headers, ["السعر"])
  const stockColumn = findHeaderIndex(template.headers, ["المخزون"])
  const unitColumn = findHeaderIndex(template.headers, ["الوحدة", "وحدة"])
  if ([productCategoryColumn, storeCategoryColumn, nameColumn, priceColumn, stockColumn].some(column => column < 0)) {
    throw new Error("قالب المنتجات يجب أن يحتوي على الاسم والسعر والمخزون ورقمي الفئة وتصنيف المتجر.")
  }

  const missingCategories = new Set<string>()
  const productRows = products.map(product => {
    const categoryName = product.category?.trim()
    if (!categoryName) throw new Error(`الصنف «${product.name}» ليس له تصنيف محفوظ.`)
    const categoryKey = normalizeHeader(categoryName)
    const originalName = [...renamedCategoryMap.entries()]
      .find(([, renamedName]) => normalizeHeader(renamedName) === categoryKey)?.[0]
    const storeCategoryId = storeCategoryIds.get(categoryKey) ??
      (originalName ? storeCategoryIds.get(normalizeHeader(originalName)) : undefined)
    if (storeCategoryId == null) missingCategories.add(categoryName)
    const row: unknown[] = Array(template.headers.length).fill("")
    row[nameColumn] = product.name
    row[priceColumn] = product.salePrice
    row[stockColumn] = product.quantity
    row[productCategoryColumn] = 7
    if (unitColumn >= 0) row[unitColumn] = product.unit.trim()
    if (storeCategoryId != null) row[storeCategoryColumn] = storeCategoryId
    return row
  })

  if (missingCategories.size > 0) {
    throw new Error(`هذه التصنيفات غير موجودة في شيت «تصنيفات المتجر» ولا يمكن تحديد أرقامها: ${[...missingCategories].join("، ")}. حدّث القالب بقائمة تصنيفات المتجر الصحيحة.`)
  }

  const productSheet = workbook.SheetNames.find(sheet => normalizeHeader(sheet) === normalizeHeader("المنتجات"))
  if (!productSheet) throw new Error("القالب لا يحتوي على شيت «المنتجات».")
  const unitSheet = workbook.SheetNames.find(sheet => normalizeHeader(sheet) === normalizeHeader("الوحدات"))
  if (!unitSheet) throw new Error("القالب لا يحتوي على شيت «الوحدات».")
  const productCategories = readCategoryTable(
    workbook,
    ["الفئات", "التصنيفات"],
    ["رقم الفئة"],
    ["اسم الفئة"],
  )
  const unitWorksheet = workbook.Sheets[unitSheet]
  const unitRows = XLSX.utils.sheet_to_json<unknown[]>(unitWorksheet, { header: 1, defval: "", raw: true })
  const unitHeaderRow = unitRows.findIndex(row =>
    findHeaderIndex(row.map(cellText), ["الوحدات المتاحة", "الوحدة", "الوحدات"]) >= 0
  )
  if (unitHeaderRow < 0) throw new Error("لم أجد عنوان عمود الوحدات في شيت «الوحدات».")
  const unitHeaders = unitRows[unitHeaderRow].map(cellText)
  const unitNameColumn = findHeaderIndex(unitHeaders, ["الوحدات المتاحة", "الوحدة", "الوحدات"])
  const units = [...new Map(products
    .map(product => product.unit.trim())
    .filter(Boolean)
    .map(unit => [normalizeHeader(unit), unit] as const)).values()]
  const unitOutputRows = units.map(unit => {
    const row: unknown[] = Array(unitHeaders.length).fill("")
    row[unitNameColumn] = unit
    return row
  })

  const productWorksheet = XLSX.utils.aoa_to_sheet([
    ...template.prefixRows,
    template.headers,
    ...productRows,
  ])
  for (const property of ["!cols", "!rows", "!merges", "!sheetViews", "!sheetFormat", "!margins"] as const) {
    if (template.worksheet[property]) productWorksheet[property] = template.worksheet[property]
  }
  productWorksheet["!autofilter"] = {
    ref: `A${template.headerRow + 1}:${XLSX.utils.encode_col(Math.max(0, template.headers.length - 1))}${template.headerRow + productRows.length + 1}`,
  }
  workbook.Sheets[productSheet] = productWorksheet

  const unitOutputWorksheet = XLSX.utils.aoa_to_sheet([unitHeaders, ...unitOutputRows])
  workbook.Sheets[unitSheet] = unitOutputWorksheet

  const categoryHeaders = productCategories.headers
  const categoryOutputRow: unknown[] = Array(categoryHeaders.length).fill("")
  categoryOutputRow[productCategories.idColumn] = 7
  categoryOutputRow[productCategories.nameColumn] = "سوبر ماركت"
  workbook.Sheets[productCategories.sheetName] = XLSX.utils.aoa_to_sheet([
    ...productCategories.rows.slice(0, productCategories.headerRow),
    categoryHeaders,
    categoryOutputRow,
  ])

  const requiredSheets = [productSheet, unitSheet, productCategories.sheetName, storeCategories.sheetName]
  workbook.SheetNames = requiredSheets
  for (const sheetName of Object.keys(workbook.Sheets)) {
    if (!requiredSheets.includes(sheetName)) delete workbook.Sheets[sheetName]
  }
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" })
}

function normalizeProductName(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLocaleLowerCase()
    .trim()
}

function normalizeCategoryText(value: string): string {
  return normalizeProductName(value).replace(/[ة]/g, "ه").replace(/[ى]/g, "ي")
}

const CANNED_UNIT_WORDS = new Set(
  ["علبة", "علب", "العلبة", "العلب", "مرطبان", "مرطبانات", "المرطبان", "المرطبانات", "برطمان", "برطمانات", "البرطمان", "البرطمانات"]
    .map(normalizeCategoryText),
)

function isFreshProduceName(value: string): boolean {
  const words = value.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const freshProduceTerms = [
    "فواكه وخضار", "خضار وفواكه", "بطاطا حلوة", "فلفل سلطان", "فلفل بلدي", "فلفل اخضر", "تمر عنقود",
    "خيار", "بندورة", "طماطم", "بطاطا", "بصل", "ثوم", "ثومة", "ليمون",
    "فليفلة", "فقوس", "جزر", "ملفوف", "كرنب", "زهرة", "قرنبيط", "باذنجان",
    "بذنجان", "كوسا", "خس", "جرجير", "بقدونس", "نعناع", "نعنع", "بطيخ",
    "شمام", "تفاح", "موز", "عنب", "برتقال", "مانجا", "جوافة", "افوكادو",
    "فجل", "قرع", "فراولة", "فريز", "رمان", "اناناس",
    "كمثرى", "خوخ", "مشمش", "كيوي", "انجاص", "فرسمونة", "ملوخية", "بامية",
    "بوملي", "سفرجل", "صنطروزة", "بلح", "خضار", "فواكه",
  ].sort((left, right) => right.length - left.length)
  const allowedQualifiers = new Set([
    "امريكي", "ابيض", "اسود", "صغير", "كبير", "بلدي", "سلطان", "ملون",
    "احمر", "اخضر", "حلوه", "ممتاز", "طازج", "طازجه", "ابو", "صره",
    "شبره", "فرز", "صيني", "تركي", "برازيلي", "فلسطيني", "محلي", "سوري",
  ])

  return freshProduceTerms.some(term => {
    const termWords = normalizeCategoryText(term).split(" ")
    if (!termWords.every((word, index) => words[index] === word)) return false
    return words.slice(termWords.length).every(word => allowedQualifiers.has(word))
  })
}

function classifyProduct(name: string, unit = ""): string | null {
  const value = normalizeCategoryText(name)
  const contains = (words: string[]) => words.some(word => value.includes(normalizeCategoryText(word)))
  const unitWords = normalizeCategoryText(unit).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (unitWords.some(word => CANNED_UNIT_WORDS.has(word))) {
    return "المعلبات والمخللات"
  }

  if (contains(["قلم", "دفتر", "براية", "محاية", "قرطاسية"])) return "القرطاسية"
  if (contains(["بامبرز", "حفاض", "حفاضة", "مناديل مبللة", "ورق مبلل", "فوط حريمي", "فوط صحية", "عجينة مسك", "مخمرية", "شامبو", "بلسم", "معجون اسنان", "فرشاة اسنان", "مزيل عرق", "ليدي سبيد", "اولويز", "كوتكس", "قصافة اظافر", "نكاشة اذن", "عيدان اذن", "جل شعر", "جل رول", "كريم شعر", "سائل يد", "حلاقة"])) {
    return "العناية الشخصية والأطفال"
  }
  if (contains(["منظف", "جلي", "كلور", "صابون", "مسحوق غسيل", "دواء غسيل", "جل غسيل", "سائل غسيل", "ملمع", "معطر جو", "معطر غسيل", "معطر ملابس", "معطر ارضيات", "ورق معطر", "مماسح مبللة", "ممسحة", "ممسح", "سائل ارضيات", "مزيل دهون", "اسفنجة", "اسفنج", "ليفة", "مبيد", "لزق فئران", "فيري", "اريال", "ورق تواليت", "محارم", "مناديل", "اكياس نفايات", "اكياس قمامة"])) {
    return "المنظفات والورقيات"
  }
  if (contains(["كاسات", "كوب", "صحون", "صحن", "طبق بيض", "اطباق بيض", "شوك بلاستيك", "معالق بلاستيك", "ملاعق", "سفرة", "مفارش", "شرشف", "قشاطة", "ادوات", "منزلي", "مطبخ", "ورق قصدير", "سلفان قصدير", "نايلون", "علب حفظ", "مماسح", "مكنسة", "مجرود", "ملاقط", "شفاطات", "فحم", "عيدان شوي", "كفات", "بطاريات", "فوط قماش", "فرشاة احذية", "عصا خشب", "اكياس حراري", "العاب"])) {
    return "الأدوات المنزلية ومستلزمات المطبخ"
  }
  if (contains(["معلب", "معلبة", "معلبات", "مخلل", "ورق عنب", "شرائح اناناس", "قطع اناناس", "زيتون شرائح", "زيتون حب", "فطر", "مشروم", "قلاية بندورة", "قلاية بندروة", "فلفل هريسة", "فلفل احمر بيونير", "فلفل احمر تنك", "متبل", "صلصة طماطم", "معجون بندورة"])) {
    return "المعلبات والمخللات"
  }
  if (contains(["بطاطا مجمدة", "خضار مجمدة", "مجمد", "مجمدة", "ايس كريم", "بوظة"])) return "المجمدات"
  if (contains(["فلفل اسود", "فلفل مطر", "شطة", "بهار", "بهارات", "كمون", "كركم", "قرفة", "هيل", "يانسون", "زعتر", "اوريجانو", "سماق", "ملح", "ماجي", "مرقة", "خميرة", "فجيتار", "دقة", "بكنج", "بكينج", "بيكنج", "فانيلا", "بذور", "كركديه", "مرمية", "ماء ورد", "ماء زهر", "نشا", "سمسم"])) {
    return "البهارات والتوابل ومستلزمات الخَبز"
  }
  if (isFreshProduceName(value)) {
    return "الخضار والفواكه"
  }
  if (contains(["حليب", "لبن", "لبنة", "جبنة", "جبن", "جبة مثلثات", "مثلثات", "قشطة", "زبادي", "روب", "زبدة", "كريمة", "موزاريلا", "حلوم", "فيتا", "جودا", "مراعي", "شمينت", "بيض", "بيضة"])) {
    return "الألبان والأجبان"
  }
  if (contains(["لحمة", "لحم", "دجاج", "دبوس", "كبدة", "نقانق", "مرتديلا", "لانشون", "سجق", "كفتة", "حبش", "سوسيس", "برغر", "برجر"])) {
    return "اللحوم والدواجن"
  }
  if (contains(["سمك", "سمكة", "تونة", "جمبري", "روبيان", "سردين", "سلمون", "فليه", "دنيس", "بكلا", "كاليماري", "انشوجة"])) {
    return "الأسماك والمأكولات البحرية"
  }
  if (contains(["عصير", "مياه", "ماء شرب", "مشروب", "كوكا", "بيبسي", "كولا", "فانتا", "شويبس", "موهيتو", "قهوة", "نسكاف", "شاي", "متة", "شراب", "كافيه", "كابتشينو", "موكا", "coffee", "مبيض كفي", "ازحيمان", "عرق سوس", "قمر الدين", "xl", "كركديه", "سحلب", "كاكاو", "هوت شوكليت"])) {
    return "المشروبات الساخنة والباردة"
  }
  if (contains(["مكسرات", "مكاديميا", "بزر", "بزر شمس", "فستق", "كاجو", "لوز", "كستنه"])) {
    return "مكسرات وتسالي"
  }
  if (contains(["شيبس", "شيبسي", "مقرمشات", "كراكر", "ذرة حمراء", "ليدن", "برنجلز", "سناكس", "قرشلة", "قسماط", "ترمس حلو", "تمر", "زبيب", "مجفف", "مجففة", "تسالي"])) {
    return "التسالي"
  }
  if (contains(["شوكولاتة", "شوكولاته", "شوكلات", "شوكو", "بسكويت", "بسكوت", "ويفر", "كريم كراميل", "حلو", "حلويات", "جيلي", "حلوى", "حلاوة", "سكاكر", "كاندي", "علكة", "لبان", "ماكنتوش", "هوهوز", "كيك", "كرواسون", "مولتو", "مصاص", "مارشملو", "مارشيملو", "نوجا", "معمول", "حلقوم", "توكس", "نوتيلا", "جوز هند", "عسل"])) {
    return "الحلويات"
  }
  if (contains(["طحين", "دقيق", "خبز", "كعك", "معجنات", "توست", "كروسان", "كنافة", "قطايف", "بقلاوة", "سميد", "فينو", "كريم شانتيه", "صن رولز"])) {
    return "المخبوزات والطحين"
  }
  if (contains(["مكرونة", "معكرونة", "شعيرية", "اندومي", "كورن فلكس", "كسكس", "فريكة", "فبركة", "ترمس", "ارز", "عدس", "حمص", "فول", "فاصوليا", "لوبيا", "برغل", "قمح", "حبوب", "ذرة", "درة", "شوفان", "سكر", "زبيب", "نشا"])) {
    return "الأرز والحبوب والبقوليات"
  }
  if (contains(["زيت", "سيرج", "سمنة", "سمن", "منجرينا", "مارجرين", "زبدة نباتية", "طحينة", "كاتشب", "كاتشاب", "مايونيز", "ميونيز", "خل", "صلصة", "سلطة تركية", "دبس", "صوص", "عسل", "مربى", "نوتيلا"])) {
    return "الزيوت والصلصات"
  }
  return null
}

type CategoryTable = {
  sheetName: string
  headerRow: number
  headers: string[]
  rows: unknown[][]
  worksheet: XLSX.WorkSheet
  idColumn: number
  nameColumn: number
  typeColumn: number
}

const PRODUCT_CATEGORY_NAMES = [
  "الخضار والفواكه",
  "المجمدات",
  "الألبان والأجبان",
  "اللحوم والدواجن",
  "الأسماك والمأكولات البحرية",
  "المعلبات والمخللات",
  "الأرز والحبوب والبقوليات",
  "الزيوت والصلصات",
  "البهارات والتوابل ومستلزمات الخَبز",
  "المخبوزات والطحين",
  "المشروبات الساخنة والباردة",
  "الحلويات",
  "التسالي",
  "مكسرات وتسالي",
  "المنظفات والورقيات",
  "العناية الشخصية والأطفال",
  "الأدوات المنزلية ومستلزمات المطبخ",
  "القرطاسية",
  "مواد غذائية متنوعة",
]

function parseSavedProductCategories(value: string): {
  categories: Record<string, string>
  unclassifiedNames: string[]
  lowStockExportNames: string[]
  categoryLabelOverrides: Record<string, string>
  customCategoryNames: string[]
  sourceCategoryNames: string[]
} {
  const parsed: unknown = JSON.parse(value)
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("صيغة سجل التصنيفات المحفوظة غير صالحة.")
  }
  const record = parsed as Record<string, unknown>
  if (record.version !== 1 || typeof record.categories !== "object" || record.categories === null || Array.isArray(record.categories)) {
    throw new Error("إصدار سجل التصنيفات المحفوظة غير مدعوم.")
  }
  const rawUnclassifiedNames = record.unclassifiedNames ?? []
  if (!Array.isArray(rawUnclassifiedNames) || !rawUnclassifiedNames.every(name => typeof name === "string")) {
    throw new Error("قائمة الأصناف غير المصنفة المحفوظة غير صالحة.")
  }
  const rawLowStockExportNames = record.lowStockExportNames ?? []
  if (!Array.isArray(rawLowStockExportNames) || !rawLowStockExportNames.every(name => typeof name === "string")) {
    throw new Error("قائمة الأصناف قليلة المخزون المختارة للملف غير صالحة.")
  }
  const rawSourceCategoryNames = record.sourceCategoryNames ?? []
  if (!Array.isArray(rawSourceCategoryNames) || !rawSourceCategoryNames.every(name => typeof name === "string" && name.trim())) {
    throw new Error("قائمة التصنيفات من الملف المحفوظة غير صالحة.")
  }
  const sourceCategoryNames = [...new Map(rawSourceCategoryNames.map(name => [
    normalizeHeader(name),
    name.trim(),
  ])).values()]

  const rawCategoryLabelOverrides = record.categoryLabelOverrides ?? {}
  if (typeof rawCategoryLabelOverrides !== "object" || rawCategoryLabelOverrides === null || Array.isArray(rawCategoryLabelOverrides)) {
    throw new Error("أسماء التصنيفات المحفوظة غير صالحة.")
  }
  const categoryLabelOverrides: Record<string, string> = {}
  for (const [name, label] of Object.entries(rawCategoryLabelOverrides)) {
    if (!name.trim() || typeof label !== "string" || !label.trim()) {
      throw new Error("يوجد اسم تصنيف أو بديل غير صالح في السجل.")
    }
    categoryLabelOverrides[name] = label.trim()
  }
  const rawCustomCategoryNames = record.customCategoryNames ?? []
  if (!Array.isArray(rawCustomCategoryNames) || !rawCustomCategoryNames.every(name => typeof name === "string" && name.trim())) {
    throw new Error("قائمة التصنيفات الإضافية المحفوظة غير صالحة.")
  }
  const customCategoryNames = rawCustomCategoryNames.map(name => name.trim())
  const availableCategories = [
    ...sourceCategoryNames.map(name => categoryLabelOverrides[name] ?? name),
    ...customCategoryNames,
  ]
  const uniqueCategoryKeys = new Set(availableCategories.map(normalizeHeader))
  if (uniqueCategoryKeys.size !== availableCategories.length) {
    throw new Error("يوجد تكرار بين أسماء التصنيفات المحفوظة.")
  }

  const categories: Record<string, string> = {}
  const unclassifiedNames = [...rawUnclassifiedNames]
  for (const [name, category] of Object.entries(record.categories)) {
    if (category === "الحلويات والتسالي") {
      unclassifiedNames.push(name)
      continue
    }
    if (!name || typeof category !== "string" || !category.trim()) {
      throw new Error("يوجد اسم أو تصنيف غير صالح في سجل التصنيفات المحفوظة.")
    }
    categories[name] = category
  }
  return { categories, unclassifiedNames, lowStockExportNames: rawLowStockExportNames, categoryLabelOverrides, customCategoryNames, sourceCategoryNames }
}

function readCategoryTable(
  workbook: XLSX.WorkBook,
  sheetAliases: string[],
  idAliases: string[],
  nameAliases: string[],
  typeAliases: string[] = [],
): CategoryTable {
  const sheetName = workbook.SheetNames.find(sheet =>
    sheetAliases.some(alias => normalizeHeader(sheet) === normalizeHeader(alias))
  )
  if (!sheetName) throw new Error(`القالب لا يحتوي على شيت «${sheetAliases[0]}».`)
  const worksheet = workbook.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: "", raw: true })
  const headerRow = rows.findIndex(row => {
    const headers = row.map(value => String(value ?? "").trim())
    return findHeaderIndex(headers, idAliases) >= 0 && findHeaderIndex(headers, nameAliases) >= 0
  })
  if (headerRow < 0) throw new Error(`لم أجد عناوين رقم واسم الفئة في شيت «${sheetName}».`)
  const headers = rows[headerRow].map(value => String(value ?? "").trim())
  return {
    sheetName,
    headerRow,
    headers,
    rows,
    worksheet,
    idColumn: findHeaderIndex(headers, idAliases),
    nameColumn: findHeaderIndex(headers, nameAliases),
    typeColumn: typeAliases.length ? findHeaderIndex(headers, typeAliases) : -1,
  }
}

function ensureCategoryIds(
  workbook: XLSX.WorkBook,
  table: CategoryTable,
  names: string[],
  defaultType = "",
  renamedNames: Map<string, string> = new Map(),
): Map<string, number> {
  const idsByName = new Map<string, number>()
  const usedIds = new Set<number>()
  let nextId = 0
  let renamedRows = false
  for (const row of table.rows.slice(table.headerRow + 1)) {
    const rawId = row[table.idColumn]
    let rawName = row[table.nameColumn]
    if (cellText(rawId) === "" && cellText(rawName) === "") continue
    const id = numericValue(rawId)
    if (id == null || !Number.isInteger(id) || id < 0) {
      throw new Error(`يوجد رقم فئة غير صالح في شيت «${table.sheetName}»: «${cellText(rawId)}».`)
    }
    if (usedIds.has(id)) throw new Error(`رقم الفئة ${id} مكرر في شيت «${table.sheetName}».`)
    usedIds.add(id)
    nextId = Math.max(nextId, id + 1)
    const renamedName = renamedNames.get(normalizeHeader(rawName))
    if (renamedName) {
      rawName = renamedName
      row[table.nameColumn] = renamedName
      renamedRows = true
    }
    const nameKey = normalizeHeader(rawName)
    if (!nameKey) continue
    if (idsByName.has(nameKey)) throw new Error(`اسم الفئة «${cellText(rawName)}» مكرر في شيت «${table.sheetName}».`)
    idsByName.set(nameKey, id)
  }

  const addedRows: unknown[][] = []
  for (const name of names) {
    const key = normalizeHeader(name)
    if (idsByName.has(key)) continue
    while (usedIds.has(nextId)) nextId += 1
    const row: unknown[] = Array(table.headers.length).fill("")
    row[table.idColumn] = nextId
    row[table.nameColumn] = name
    if (table.typeColumn >= 0) row[table.typeColumn] = defaultType
    idsByName.set(key, nextId)
    usedIds.add(nextId)
    nextId += 1
    addedRows.push(row)
  }

  if (addedRows.length > 0 || renamedRows) {
    const worksheet = XLSX.utils.aoa_to_sheet([...table.rows, ...addedRows])
    for (const property of ["!cols", "!rows", "!merges", "!sheetViews", "!sheetFormat", "!margins"] as const) {
      if (table.worksheet[property]) worksheet[property] = table.worksheet[property]
    }
    workbook.Sheets[table.sheetName] = worksheet
  }
  return idsByName
}

function categoryIdsForProducts(
  workbook: XLSX.WorkBook,
  products: ProductRow[],
  additionalNames: string[] = [],
  renamedNames: Map<string, string> = new Map(),
): {
  product: Map<string, number>
  store: Map<string, number>
} {
  const usedNames = new Set<string>()
  for (const product of products) {
    const category = product.category ?? classifyProduct(product.name, product.unit)
    if (!category) throw new Error(`يحتاج الصنف «${product.name}» إلى اختيار تصنيف قبل التنزيل.`)
    usedNames.add(category)
  }
  const names: string[] = []
  const addName = (name: string) => {
    const key = normalizeHeader(name)
    if (!names.some(existing => normalizeHeader(existing) === key)) names.push(name)
  }
  for (const name of PRODUCT_CATEGORY_NAMES) {
    if (usedNames.has(name)) addName(name)
  }
  for (const name of additionalNames) addName(name)
  for (const name of usedNames) addName(name)
  const productCategories = readCategoryTable(workbook, ["الفئات", "التصنيفات"], ["رقم الفئة"], ["اسم الفئة"])
  const storeCategories = readCategoryTable(workbook, ["تصنيفات المتجر"], ["رقم التصنيف"], ["اسم التصنيف"], ["نوع التصنيف"])
  return {
    product: ensureCategoryIds(workbook, productCategories, names, "", renamedNames),
    store: ensureCategoryIds(workbook, storeCategories, names, "standard", renamedNames),
  }
}

function ensureUnitValues(workbook: XLSX.WorkBook, products: ProductRow[]): Map<string, string> {
  const sheetName = workbook.SheetNames.find(sheet => normalizeHeader(sheet) === normalizeHeader("الوحدات"))
  if (!sheetName) throw new Error("القالب لا يحتوي على شيت «الوحدات».")
  const worksheet = workbook.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: "", raw: true })
  const headerRow = rows.findIndex(row =>
    findHeaderIndex(row.map(value => String(value ?? "").trim()), ["الوحدات المتاحة", "الوحدة", "الوحدات"]) >= 0
  )
  if (headerRow < 0) throw new Error("لم أجد عنوان عمود الوحدات في شيت «الوحدات».")
  const headers = rows[headerRow].map(value => String(value ?? "").trim())
  const unitColumn = findHeaderIndex(headers, ["الوحدات المتاحة", "الوحدة", "الوحدات"])
  const unitsByKey = new Map<string, string>()
  for (const row of rows.slice(headerRow + 1)) {
    const unit = cellText(row[unitColumn])
    if (!unit || normalizeHeader(unit).startsWith(normalizeHeader("ملاحظة"))) continue
    const key = normalizeHeader(unit)
    if (!unitsByKey.has(key)) unitsByKey.set(key, unit)
  }

  const additions: unknown[][] = []
  for (const product of products) {
    const unit = cellText(product.unit)
    if (!unit) continue
    const key = normalizeHeader(unit)
    if (unitsByKey.has(key)) continue
    unitsByKey.set(key, unit)
    const row: unknown[] = Array(headers.length).fill("")
    row[unitColumn] = unit
    additions.push(row)
  }

  if (additions.length > 0) {
    const noteRow = rows.findIndex((row, index) =>
      index > headerRow && normalizeHeader(cellText(row[unitColumn])).startsWith(normalizeHeader("ملاحظة"))
    )
    const insertIndex = noteRow < 0 ? rows.length : noteRow
    const worksheetWithUnits = XLSX.utils.aoa_to_sheet([
      ...rows.slice(0, insertIndex),
      ...additions,
      ...rows.slice(insertIndex),
    ])
    for (const property of ["!cols", "!rows", "!merges", "!sheetViews", "!sheetFormat", "!margins"] as const) {
      if (worksheet[property]) worksheetWithUnits[property] = worksheet[property]
    }
    workbook.Sheets[sheetName] = worksheetWithUnits
  }
  return unitsByKey
}

function parsePriceUpdateTemplateFile(name: string, data: ArrayBuffer): TemplateFile {
  const template = parseTemplateFile(name, data)
  if (findHeaderIndex(template.headers, ["رقم المنتج"]) < 0) {
    throw new Error("ملف المنتجات من المتجر يجب أن يحتوي على عمود «رقم المنتج».")
  }
  return template
}

function buildPriceUpdatePlan(template: TemplateFile, source: SourceFile): PriceUpdatePlan {
  if (source.columns.salePrice < 0) {
    throw new Error("كشف الأسعار لا يحتوي على عمود «سعر البيع».")
  }
  const sourcePricesByName = new Map<string, number[]>()
  for (const row of source.rows) {
    const nameKey = normalizeProductName(row[source.columns.name])
    const price = numericValue(row[source.columns.salePrice])
    if (!nameKey || price == null) continue
    const prices = sourcePricesByName.get(nameKey) ?? []
    prices.push(price)
    sourcePricesByName.set(nameKey, prices)
  }

  const idColumn = findHeaderIndex(template.headers, ["رقم المنتج"])
  const nameColumn = findHeaderIndex(template.headers, ["اسم المنتج"])
  const priceColumn = findHeaderIndex(template.headers, ["السعر"])
  if (nameColumn < 0 || priceColumn < 0) {
    throw new Error("ملف منتجات المتجر يجب أن يحتوي على عمودي «اسم المنتج» و«السعر».")
  }
  const sourceRows = XLSX.utils.sheet_to_json<unknown[]>(template.worksheet, {
    header: 1,
    defval: "",
    raw: true,
  })
  const existingRowsByName = new Map<string, number[]>()
  for (let rowIndex = template.headerRow + 1; rowIndex < sourceRows.length; rowIndex += 1) {
    const row = sourceRows[rowIndex]
    if (idColumn >= 0 && cellText(row[idColumn]) && numericValue(row[idColumn]) == null) {
      throw new Error(`يوجد رقم منتج غير صالح في صف ${rowIndex + 1}: «${cellText(row[idColumn])}».`)
    }
    const nameKey = normalizeProductName(row[nameColumn])
    if (!nameKey) continue
    const rowIndices = existingRowsByName.get(nameKey) ?? []
    rowIndices.push(rowIndex)
    existingRowsByName.set(nameKey, rowIndices)
  }

  const matches: PriceUpdateMatch[] = []
  let ambiguousCount = 0
  let ambiguousStoreProductCount = 0
  for (const [nameKey, priceValues] of sourcePricesByName) {
    const existingRowIndices = existingRowsByName.get(nameKey)
    if (!existingRowIndices) continue
    if (priceValues.length !== 1 || existingRowIndices.length !== 1) {
      ambiguousCount += Math.max(priceValues.length, existingRowIndices.length)
      ambiguousStoreProductCount += existingRowIndices.length
      continue
    }
    const rowIndex = existingRowIndices[0]
    matches.push({
      rowIndex,
      productName: cellText(sourceRows[rowIndex][nameColumn]),
      oldPrice: numericValue(sourceRows[rowIndex][priceColumn]),
      newPrice: priceValues[0],
    })
  }
  const existingProductCount = [...existingRowsByName.values()]
    .reduce((count, rowIndices) => count + rowIndices.length, 0)
  const unmatchedProductCount = existingProductCount - matches.length - ambiguousStoreProductCount
  return { matches, ambiguousCount, unmatchedProductCount }
}

function buildPriceUpdateWorkbook(template: TemplateFile, matches: PriceUpdateMatch[]): ArrayBuffer {
  if (matches.length === 0) throw new Error("لم يتم العثور على منتجات يمكن تحديث أسعارها.")
  const workbook = XLSX.read(template.data, { type: "array", cellDates: false })
  const priceColumn = findHeaderIndex(template.headers, ["السعر"])
  const outputRows = XLSX.utils.sheet_to_json<unknown[]>(template.worksheet, {
    header: 1,
    defval: "",
    raw: true,
  })
  for (const match of matches) outputRows[match.rowIndex][priceColumn] = match.newPrice
  const worksheet = XLSX.utils.aoa_to_sheet([
    ...outputRows,
  ])
  for (const property of ["!cols", "!rows", "!merges", "!sheetViews", "!sheetFormat", "!margins"] as const) {
    if (template.worksheet[property]) worksheet[property] = template.worksheet[property]
  }
  worksheet["!autofilter"] = {
    ref: `A${template.headerRow + 1}:${XLSX.utils.encode_col(Math.max(0, template.headers.length - 1))}${outputRows.length}`,
  }
  workbook.Sheets[template.sheetName] = worksheet
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" })
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("ar", { maximumFractionDigits: 3 }).format(value)
}

export function ProductTemplateTool({ title = "تجهيز المنتجات من كشف بيت الجملة" }: { title?: string } = {}) {
  const [source, setSource] = useState<SourceFile | null>(null)
  const [existingProductsFile, setExistingProductsFile] = useState<ExistingProductsFile | null>(null)
  const [sourceCategoryNames, setSourceCategoryNames] = useState<string[]>([])
  const [template, setTemplate] = useState<TemplateFile | null>(null)
  const [priceTemplate, setPriceTemplate] = useState<TemplateFile | null>(null)
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, string>>({})
  const [categoryLabelOverrides, setCategoryLabelOverrides] = useState<Record<string, string>>({})
  const [customCategoryNames, setCustomCategoryNames] = useState<string[]>([])
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, string>>({})
  const [newCategoryName, setNewCategoryName] = useState("")
  const [categoryManagerError, setCategoryManagerError] = useState("")
  const [unclassifiedOverrides, setUnclassifiedOverrides] = useState<Set<string>>(() => new Set())
  const [lowStockExportNames, setLowStockExportNames] = useState<Set<string>>(() => new Set())
  const [publishedProductsDialogOpen, setPublishedProductsDialogOpen] = useState(false)
  const [outOfStockDialogOpen, setOutOfStockDialogOpen] = useState(false)
  const [outOfStockSearch, setOutOfStockSearch] = useState("")
  const [lowStockDialogOpen, setLowStockDialogOpen] = useState(false)
  const [lowStockSearch, setLowStockSearch] = useState("")
  const [categoryReviewPage, setCategoryReviewPage] = useState(0)
  const [unclassifiedProductSearch, setUnclassifiedProductSearch] = useState("")
  const [classifiedProductSearch, setClassifiedProductSearch] = useState("")
  const [classifiedCategorySearch, setClassifiedCategorySearch] = useState("")
  const [showPriceUpdatePreview, setShowPriceUpdatePreview] = useState(false)
  const [savedCategoriesReady, setSavedCategoriesReady] = useState(false)
  const [categoryStorageWritable, setCategoryStorageWritable] = useState(false)
  const [categoryStorageError, setCategoryStorageError] = useState("")
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(PRODUCT_CATEGORY_STORAGE_KEY)
      if (saved) {
        const parsed = parseSavedProductCategories(saved)
        setCategoryOverrides(parsed.categories)
        setUnclassifiedOverrides(new Set(parsed.unclassifiedNames))
        setLowStockExportNames(new Set(parsed.lowStockExportNames))
        setCategoryLabelOverrides(parsed.categoryLabelOverrides)
        setCustomCategoryNames(parsed.customCategoryNames)
        setSourceCategoryNames(parsed.sourceCategoryNames)
      }
      setCategoryStorageWritable(true)
    } catch (cause) {
      setCategoryStorageError(cause instanceof Error
        ? `تعذر تحميل التصنيفات المحفوظة: ${cause.message}`
        : "تعذر تحميل التصنيفات المحفوظة من هذا المتصفح.")
    }
    setSavedCategoriesReady(true)
  }, [])

  const categoryOptions = useMemo(() => [
    ...sourceCategoryNames.map(name => categoryLabelOverrides[name] ?? name),
    ...customCategoryNames,
  ], [sourceCategoryNames, categoryLabelOverrides, customCategoryNames])
  const renamedCategoryMap = useMemo(() => new Map(
    sourceCategoryNames
      .filter(name => categoryLabelOverrides[name] && normalizeHeader(name) !== normalizeHeader(categoryLabelOverrides[name]))
      .map(name => [normalizeHeader(name), categoryLabelOverrides[name]] as const)
  ), [sourceCategoryNames, categoryLabelOverrides])
  const categoryNamesToEnsure = categoryOptions

  const resolveProductCategory = (product: ProductRow): string | null => {
    const key = normalizeProductName(product.name)
    if (unclassifiedOverrides.has(key)) return null

    const savedCategory = categoryOverrides[key]
    if (savedCategory && categoryOptions.includes(savedCategory)) return savedCategory

    const inferredCategory = classifyProduct(product.name, product.unit)
    const sourceCategory = inferredCategory
      ? sourceCategoryNames.find(name => normalizeHeader(name) === normalizeHeader(inferredCategory))
      : undefined
    return sourceCategory
      ? categoryLabelOverrides[sourceCategory] ?? sourceCategory
      : inferredCategory
        ? categoryOptions.find(name => normalizeHeader(name) === normalizeHeader(inferredCategory)) ?? null
        : null
  }

  const sourceProducts = useMemo(() => source ? selectedProducts(source) : [], [source])
  const existingProductNames = useMemo(() =>
    new Set(existingProductsFile?.productNames.map(normalizeProductName) ?? []),
  [existingProductsFile])
  const matchingExistingProductCount = useMemo(() =>
    sourceProducts.filter(product => existingProductNames.has(normalizeProductName(product.name))).length,
  [sourceProducts, existingProductNames])
  const matchingExistingProducts = useMemo(() => {
    const matches = new Map<string, string>()
    for (const product of sourceProducts) {
      const key = normalizeProductName(product.name)
      if (existingProductNames.has(key) && !matches.has(key)) matches.set(key, product.name)
    }
    return [...matches.values()]
  }, [sourceProducts, existingProductNames])
  const products = useMemo(() =>
    sourceProducts.filter(product => !existingProductNames.has(normalizeProductName(product.name))),
  [sourceProducts, existingProductNames])
  const missingPriceCount = useMemo(() => source
    ? source.rows.filter(row =>
      cellText(row[source.columns.name]) &&
      numericValue(row[source.columns.salePrice]) == null
    ).length
    : 0, [source])
  const lowStockProducts = useMemo(() => products.filter(product =>
    product.quantity > 0 && product.quantity < LOW_STOCK_THRESHOLD
  ), [products])
  const outOfStockProducts = useMemo(() => products.filter(product =>
    product.quantity <= 0
  ), [products])
  const uniqueOutOfStockProducts = useMemo(() => {
    const uniqueProducts = new Map<string, ProductRow>()
    for (const product of outOfStockProducts) {
      const key = normalizeProductName(product.name)
      if (!uniqueProducts.has(key)) uniqueProducts.set(key, product)
    }
    return [...uniqueProducts.values()]
  }, [outOfStockProducts])
  const uniqueLowStockProducts = useMemo(() => {
    const uniqueProducts = new Map<string, ProductRow>()
    for (const product of lowStockProducts) {
      const key = normalizeProductName(product.name)
      if (!uniqueProducts.has(key)) uniqueProducts.set(key, product)
    }
    return [...uniqueProducts.values()]
  }, [lowStockProducts])
  const filteredLowStockProducts = useMemo(() => {
    const query = normalizeProductName(lowStockSearch)
    return uniqueLowStockProducts.filter(product =>
      normalizeProductName(product.name).includes(query)
    )
  }, [uniqueLowStockProducts, lowStockSearch])
  const filteredOutOfStockProducts = useMemo(() => {
    const query = normalizeProductName(outOfStockSearch)
    return uniqueOutOfStockProducts.filter(product =>
      normalizeProductName(product.name).includes(query)
    )
  }, [uniqueOutOfStockProducts, outOfStockSearch])
  const exportProducts = useMemo(() => products.filter(product =>
    product.quantity >= LOW_STOCK_THRESHOLD
  ), [products])
  const storeFileProducts = useMemo(() => [
    ...exportProducts,
    ...lowStockProducts.filter(product =>
      lowStockExportNames.has(normalizeProductName(product.name))
    ),
  ], [exportProducts, lowStockProducts, lowStockExportNames])
  const classifiedProducts = useMemo(() => storeFileProducts.map(product => ({
    ...product,
    category: resolveProductCategory(product),
  })), [storeFileProducts, categoryOverrides, categoryLabelOverrides, customCategoryNames, sourceCategoryNames, categoryOptions, unclassifiedOverrides])
  useEffect(() => {
    if (!savedCategoriesReady || !categoryStorageWritable) return

    const categories = { ...categoryOverrides }
    for (const key of unclassifiedOverrides) delete categories[key]
    for (const product of classifiedProducts) {
      const key = normalizeProductName(product.name)
      if (product.category && !unclassifiedOverrides.has(key)) categories[key] = product.category
    }
    const currentKeys = Object.keys(categoryOverrides)
    const nextKeys = Object.keys(categories)
    const categoriesChanged = currentKeys.length !== nextKeys.length ||
      nextKeys.some(key => categoryOverrides[key] !== categories[key])
    if (categoriesChanged) setCategoryOverrides(categories)

    try {
      window.localStorage.setItem(PRODUCT_CATEGORY_STORAGE_KEY, JSON.stringify({
        version: 1,
        categories,
        unclassifiedNames: [...unclassifiedOverrides],
        lowStockExportNames: [...lowStockExportNames],
        categoryLabelOverrides,
        customCategoryNames,
      }))
      setCategoryStorageError(previous => previous ? "" : previous)
    } catch (cause) {
      setCategoryStorageWritable(false)
      setCategoryStorageError(cause instanceof Error
        ? `تعذر حفظ التصنيفات في هذا المتصفح: ${cause.message}`
        : "تعذر حفظ التصنيفات في هذا المتصفح.")
    }
  }, [categoryOverrides, unclassifiedOverrides, lowStockExportNames, classifiedProducts, categoryLabelOverrides, customCategoryNames, sourceCategoryNames, savedCategoriesReady, categoryStorageWritable])
  const unclassifiedProducts = useMemo(() => {
    const uniqueProducts = new Map<string, ProductRow>()
    for (const product of classifiedProducts) {
      if (product.category) continue
      const key = normalizeProductName(product.name)
      if (!uniqueProducts.has(key)) uniqueProducts.set(key, product)
    }
    return [...uniqueProducts.values()]
  }, [classifiedProducts])
  const filteredUnclassifiedProducts = useMemo(() => {
    const query = normalizeProductName(unclassifiedProductSearch)
    return unclassifiedProducts.filter(product =>
      normalizeProductName(product.name).includes(query)
    )
  }, [unclassifiedProducts, unclassifiedProductSearch])
  const categoryReviewPageCount = Math.ceil(filteredUnclassifiedProducts.length / CATEGORY_REVIEW_PAGE_SIZE)
  const currentCategoryReviewPage = Math.min(categoryReviewPage, Math.max(0, categoryReviewPageCount - 1))
  const visibleUnclassifiedProducts = useMemo(() => {
    const start = currentCategoryReviewPage * CATEGORY_REVIEW_PAGE_SIZE
    return filteredUnclassifiedProducts.slice(start, start + CATEGORY_REVIEW_PAGE_SIZE)
  }, [filteredUnclassifiedProducts, currentCategoryReviewPage])
  const classifiedProductNames = useMemo(() => {
    const uniqueProducts = new Map<string, ProductRow>()
    for (const product of classifiedProducts) {
      if (!product.category) continue
      const key = normalizeProductName(product.name)
      if (!uniqueProducts.has(key)) uniqueProducts.set(key, product)
    }
    return [...uniqueProducts.values()]
  }, [classifiedProducts])
  const visibleClassifiedProducts = useMemo(() => {
    const productQuery = normalizeProductName(classifiedProductSearch)
    const categoryQuery = normalizeCategoryText(classifiedCategorySearch)
    return classifiedProductNames.filter(product =>
      normalizeProductName(product.name).includes(productQuery) &&
      normalizeCategoryText(product.category ?? "").includes(categoryQuery)
    )
  }, [classifiedProductNames, classifiedProductSearch, classifiedCategorySearch])
  const inStockCount = exportProducts.length
  const outOfStockCount = outOfStockProducts.length
  const selectedLowStockCount = uniqueLowStockProducts.filter(product =>
    lowStockExportNames.has(normalizeProductName(product.name))
  ).length
  const classifiedExportProducts = useMemo(() =>
    classifiedProducts.filter(product => product.category !== null),
  [classifiedProducts])
  const classifiedProductBatchCount = Math.ceil(classifiedExportProducts.length / PRODUCT_BATCH_SIZE)
  const priceUpdatePlanState = useMemo<PriceUpdatePlanState | null>(() => {
    if (!source || !priceTemplate) return null
    try {
      return { status: "ready", plan: buildPriceUpdatePlan(priceTemplate, source) }
    } catch (cause) {
      return {
        status: "error",
        message: cause instanceof Error ? cause.message : "تعذر تجهيز دفعات تحديث الأسعار.",
      }
    }
  }, [source, priceTemplate])

  const loadSource = async (file?: File) => {
    if (!file) return
    setPublishedProductsDialogOpen(false)
    setOutOfStockDialogOpen(false)
    setLowStockDialogOpen(false)
    setOutOfStockSearch("")
    setLowStockSearch("")
    setSource(null)
    setCategoryReviewPage(0)
    setClassifiedProductSearch("")
    setClassifiedCategorySearch("")
    setError("")
    setSuccess("")
    try {
      setSource(parseSourceFile(file.name, await file.arrayBuffer()))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت قراءة ملف الأصناف.")
    }
  }

  const loadExistingProducts = async (file?: File) => {
    if (!file) return
    setPublishedProductsDialogOpen(false)
    setExistingProductsFile(null)
    setError("")
    setSuccess("")
    try {
      setExistingProductsFile(parseExistingProductsFile(file.name, await file.arrayBuffer()))
    } catch (cause) {
      setError(cause instanceof Error
        ? cause.message
        : "تعذرت قراءة ملف المنتجات الموجودة في المتجر.")
    }
  }

  const loadTemplate = async (file?: File) => {
    if (!file) return
    setTemplate(null)
    setError("")
    setSuccess("")
    try {
      const data = await file.arrayBuffer()
      const parsedTemplate = parseTemplateFile(file.name, data)
      setTemplate(parsedTemplate)
      setSourceCategoryNames(parseTemplateStoreCategories(data))
      setCategoryManagerError("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت قراءة قالب المنتجات.")
    }
  }

  const loadPriceTemplate = async (file?: File) => {
    if (!file) return
    setPriceTemplate(null)
    setError("")
    setSuccess("")
    try {
      setPriceTemplate(parsePriceUpdateTemplateFile(file.name, await file.arrayBuffer()))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت قراءة قالب تحديث الأسعار.")
    }
  }

  const downloadClassifiedStoreWorkbook = (batchIndex: number) => {
    if (!template || classifiedExportProducts.length === 0) return
    setError("")
    setSuccess("")
    try {
      if (!savedCategoriesReady) throw new Error("انتظر حتى يكتمل تحميل التصنيفات المحفوظة.")
      const start = batchIndex * PRODUCT_BATCH_SIZE
      const batch = classifiedExportProducts.slice(start, start + PRODUCT_BATCH_SIZE)
      if (batch.length === 0) throw new Error("لا توجد أصناف مصنّفة في هذه الدفعة.")
      const data = buildClassifiedStoreWorkbook(template, batch, renamedCategoryMap)
      const blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = `منتجات-بيت-الجملة-جاهزة-للمتجر-${String(batchIndex + 1).padStart(2, "0")}.xlsx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setSuccess(`تم تنزيل ملف المتجر الجاهز ${String(batchIndex + 1).padStart(2, "0")} ويحتوي ${batch.length.toLocaleString("ar")} صنفاً مصنّفاً (بحد أقصى ${PRODUCT_BATCH_SIZE} صنف لكل ملف).`)
    } catch (cause) {
      setError(cause instanceof Error
        ? `تعذر إنشاء ملف المتجر الجاهز: ${cause.message}`
        : "تعذر إنشاء ملف المتجر الجاهز.")
    }
  }

  const downloadPriceUpdate = () => {
    if (!source || !priceTemplate || priceUpdatePlanState?.status !== "ready") return
    setError("")
    setSuccess("")
    try {
      const { matches, ambiguousCount, unmatchedProductCount } = priceUpdatePlanState.plan
      const data = buildPriceUpdateWorkbook(priceTemplate, matches)
      const blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = "تحديث-أسعار-منتجات-المتجر.xlsx"
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setShowPriceUpdatePreview(false)
      setSuccess(`تم تحديث أسعار ${matches.length.toLocaleString("ar")} منتجاً مطابقاً بالاسم في ملف منتجات المتجر. لم تتغير الأسماء أو الأرقام أو المخزون أو التصنيفات.${unmatchedProductCount > 0 ? ` بقي ${unmatchedProductCount.toLocaleString("ar")} منتجاً من الملف دون تحديث لعدم وجود تطابق فريد.` : ""}${ambiguousCount > 0 ? ` تم تجاوز ${ambiguousCount.toLocaleString("ar")} حالة اسم مكرر لتجنب تحديث منتج غير مؤكد.` : ""}`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر إنشاء ملف تحديث الأسعار: ${cause.message}` : "تعذر إنشاء ملف تحديث الأسعار.")
    }
  }

  const assignCategory = (productName: string, category: string) => {
    const key = normalizeProductName(productName)
    if (!category) {
      setCategoryOverrides(previous => {
        if (!(key in previous)) return previous
        const next = { ...previous }
        delete next[key]
        return next
      })
      setUnclassifiedOverrides(previous => {
        if (previous.has(key)) return previous
        const next = new Set(previous)
        next.add(key)
        return next
      })
      return
    }
    setCategoryOverrides(previous => ({ ...previous, [key]: category }))
    setUnclassifiedOverrides(previous => {
      if (!previous.has(key)) return previous
      const next = new Set(previous)
      next.delete(key)
      return next
    })
  }

  const toggleLowStockExport = (productName: string) => {
    const key = normalizeProductName(productName)
    setLowStockExportNames(previous => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const validateCategoryName = (value: string, currentName = ""): string | null => {
    const name = value.trim()
    if (!name) {
      setCategoryManagerError("اكتب اسم التصنيف أولاً.")
      return null
    }
    const nameKey = normalizeHeader(name)
    if (categoryOptions.some(category =>
      normalizeHeader(category) !== normalizeHeader(currentName) &&
      normalizeHeader(category) === nameKey
    )) {
      setCategoryManagerError(`التصنيف «${name}» موجود بالفعل.`)
      return null
    }
    return name
  }

  const renameProductCategoryReferences = (previousName: string, nextName: string) => {
    setCategoryOverrides(previous => {
      let changed = false
      const next = { ...previous }
      for (const [productName, category] of Object.entries(previous)) {
        if (category !== previousName) continue
        next[productName] = nextName
        changed = true
      }
      return changed ? next : previous
    })
  }

  const renameSourceCategory = (baseName: string, value: string) => {
    const currentName = categoryLabelOverrides[baseName] ?? baseName
    const nextName = validateCategoryName(value, currentName)
    if (!nextName) return
    setCategoryLabelOverrides(previous => {
      const next = { ...previous }
      if (nextName === baseName) delete next[baseName]
      else next[baseName] = nextName
      return next
    })
    renameProductCategoryReferences(currentName, nextName)
    setCategoryManagerError("")
  }

  const renameCustomCategory = (index: number, value: string) => {
    const currentName = customCategoryNames[index]
    if (!currentName) return
    const nextName = validateCategoryName(value, currentName)
    if (!nextName) return
    setCustomCategoryNames(previous => previous.map((name, currentIndex) =>
      currentIndex === index ? nextName : name
    ))
    renameProductCategoryReferences(currentName, nextName)
    setCategoryManagerError("")
  }

  const addCustomCategory = () => {
    const name = validateCategoryName(newCategoryName)
    if (!name) return
    setCustomCategoryNames(previous => [...previous, name])
    setNewCategoryName("")
    setCategoryManagerError("")
  }

  const cancelAllClassifications = () => {
    const keys = classifiedProductNames.map(product => normalizeProductName(product.name))
    if (keys.length === 0) return
    if (!window.confirm(`إلغاء تصنيف ${keys.length.toLocaleString("ar")} اسماً مصنفاً؟ ستُنقل إلى قائمة «بحاجة إلى تصنيفك»، وسيتوقف التنزيل حتى تختار تصنيفاً لها.`)) return

    setCategoryOverrides(previous => {
      const next = { ...previous }
      for (const key of keys) delete next[key]
      return next
    })
    setUnclassifiedOverrides(previous => {
      const next = new Set(previous)
      for (const key of keys) next.add(key)
      return next
    })
    setCategoryReviewPage(0)
  }

  const changeSourceColumn = (key: keyof SourceColumns, value: string) => {
    const index = Number(value)
    if (!Number.isInteger(index) || index < 0) return
    setSource(previous => previous ? { ...previous, columns: { ...previous.columns, [key]: index } } : previous)
  }

  useEffect(() => {
    if (source && existingProductsFile && matchingExistingProducts.length > 0) {
      setPublishedProductsDialogOpen(true)
    }
  }, [source, existingProductsFile, matchingExistingProducts])

  return (
    <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-6">
      <header className="rounded-2xl border bg-white p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-indigo-50 p-3 text-indigo-700"><FileSpreadsheet className="h-6 w-6" /></div>
          <div>
            <h1 className="text-xl font-bold">{title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">ارفع كشف بيت الجملة والتيمبلت، وملف المنتجات المنشورة لمنع التكرار، وملف منتجات المتجر لتحديث الأسعار. تُصدّر الأصناف ذات مخزون ٢٠ فأكثر تلقائياً؛ ويمكن اختيار أصناف مخزون ١ إلى ١٩ من نافذة «قليل المخزون» لإضافتها بعد تصنيفها. الأصناف ذات المخزون صفر أو أقل مستبعدة.</p>
          </div>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <label className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 bg-white p-5 transition-colors hover:border-indigo-400 hover:bg-indigo-50/30">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-indigo-700" />١. كشف الأصناف والأسعار الجديدة</span>
          <span className="mt-2 block text-xs text-muted-foreground">كشف بيت الجملة بصيغة Excel (.xlsx أو .xls)</span>
          <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">{source?.name ?? "اضغط لاختيار ملف الأصناف"}</span>
          <input type="file" accept=".xlsx,.xls" className="sr-only" onChange={event => { void loadSource(event.target.files?.[0]); event.currentTarget.value = "" }} />
        </label>
        <label className="cursor-pointer rounded-2xl border-2 border-dashed border-violet-300 bg-white p-5 transition-colors hover:border-violet-500 hover:bg-violet-50/30">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-violet-700" />٢. الأصناف المنشورة لمنع التكرار (اختياري)</span>
          <span className="mt-2 block text-xs text-muted-foreground">ارفع ملف الأصناف المنشورة من منصة اطلب؛ ستُستبعد الأسماء الموجودة فيه من المنتجات الجديدة.</span>
          <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">{existingProductsFile?.name ?? "اضغط لاختيار ملف المنتجات الحالية"}</span>
          <input type="file" accept=".xlsx,.xls,.csv" className="sr-only" onChange={event => { void loadExistingProducts(event.target.files?.[0]); event.currentTarget.value = "" }} />
        </label>
        <label className="cursor-pointer rounded-2xl border-2 border-dashed border-emerald-400 bg-white p-5 transition-colors hover:border-emerald-500 hover:bg-emerald-50/30">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-emerald-700" />٣. قالب المنتجات الجاهز</span>
          <span className="mt-2 block text-xs text-muted-foreground">القالب الذي يحتوي شيت «المنتجات» و«الوحدات» و«الفئات» و«تصنيفات المتجر»؛ تُستخدم تصنيفاته وأرقامها مباشرة.</span>
          <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">{template?.name ?? "اضغط لاختيار ملف القالب"}</span>
          <input type="file" accept=".xlsx,.xls" className="sr-only" onChange={event => { void loadTemplate(event.target.files?.[0]); event.currentTarget.value = "" }} />
        </label>
        <label className="cursor-pointer rounded-2xl border-2 border-dashed border-amber-400 bg-white p-5 transition-colors hover:border-amber-500 hover:bg-amber-50/30">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-amber-700" />٤. ملف منتجات المتجر لتحديثه</span>
          <span className="mt-2 block text-xs text-muted-foreground">ارفع ملف المنتجات من منصة اطلب؛ ستبقى أرقامه وبقية بياناته كما هي.</span>
          <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">{priceTemplate?.name ?? "اضغط لاختيار ملف منتجات المتجر"}</span>
          <input type="file" accept=".xlsx,.xls" className="sr-only" onChange={event => { void loadPriceTemplate(event.target.files?.[0]); event.currentTarget.value = "" }} />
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
              <span className="rounded-xl bg-emerald-50 px-3 py-2 text-emerald-800">{inStockCount.toLocaleString("ar")} مخزونها ٢٠ فأكثر</span>
              <button type="button" onClick={() => setOutOfStockDialogOpen(true)}
                aria-haspopup="dialog"
                disabled={outOfStockCount === 0}
                className="rounded-xl bg-slate-100 px-3 py-2 text-slate-700 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50">
                {outOfStockCount.toLocaleString("ar")} بلا مخزون
              </button>
              <button type="button" onClick={() => setLowStockDialogOpen(true)}
                aria-haspopup="dialog"
                disabled={lowStockProducts.length === 0}
                className="rounded-xl bg-amber-50 px-3 py-2 text-amber-800 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:cursor-not-allowed disabled:opacity-50">
                {lowStockProducts.length.toLocaleString("ar")} قليل المخزون
              </button>
            </div>
          </div>
          {existingProductsFile && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs leading-5 text-violet-900">
            <p>
              تمت قراءة {existingProductsFile.productNames.length.toLocaleString("ar")} اسماً من «{existingProductsFile.name}». استُبعد {matchingExistingProductCount.toLocaleString("ar")} صنفاً منشوراً من التصنيف والتنزيل لتجنب التكرار.
            </p>
            {matchingExistingProducts.length > 0 && <button type="button"
              onClick={() => setPublishedProductsDialogOpen(true)}
              className="shrink-0 rounded-lg border border-violet-300 bg-white px-3 py-1.5 font-semibold hover:bg-violet-100">
              عرض الأصناف المنشورة
            </button>}
          </div>}
          <Dialog open={publishedProductsDialogOpen} onOpenChange={setPublishedProductsDialogOpen}>
            <DialogContent dir="rtl" className="max-w-2xl">
              <DialogHeader className="text-right sm:text-right">
                <DialogTitle>أصناف منشورة مسبقاً</DialogTitle>
                <DialogDescription>
                  هذه الأسماء الـ {matchingExistingProducts.length.toLocaleString("ar")} موجودة في ملف المنتجات المنشورة، لذلك استُبعدت من أصناف بيت الجملة ولن تظهر ضمن المنتجات الجديدة.
                </DialogDescription>
              </DialogHeader>
              <div className="max-h-[60vh] overflow-y-auto rounded-lg border bg-slate-50 p-3">
                <ol className="list-inside list-decimal space-y-1 text-sm">
                  {matchingExistingProducts.map(name => <li key={normalizeProductName(name)} className="py-1">{name}</li>)}
                </ol>
              </div>
            </DialogContent>
          </Dialog>
          <Dialog open={outOfStockDialogOpen} onOpenChange={setOutOfStockDialogOpen}>
            <DialogContent dir="rtl" className="max-w-3xl">
              <DialogHeader className="text-right sm:text-right">
                <DialogTitle>الأصناف بلا مخزون</DialogTitle>
                <DialogDescription>
                  {outOfStockCount.toLocaleString("ar")} صنفاً مستبعداً من ملف الإكسل، بأسماء فريدة عددها {uniqueOutOfStockProducts.length.toLocaleString("ar")}. التصنيف أو إلغاءه يُحفظ ويُطبق على كل الأصناف التي لها الاسم نفسه.
                </DialogDescription>
              </DialogHeader>
              <label className="block text-xs font-medium">
                البحث بالاسم
                <input type="search" value={outOfStockSearch}
                  onChange={event => setOutOfStockSearch(event.target.value)}
                  placeholder="اكتب اسم الصنف" className="mt-1.5 w-full rounded-lg border bg-white px-3 py-2" />
              </label>
              {categoryOptions.length === 0 && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                ارفع قالب المنتجات أو أضف تصنيفاً في «إدارة أسماء التصنيفات» لتصنيف الأصناف.
              </p>}
              <div className="max-h-[55vh] space-y-2 overflow-y-auto rounded-lg border bg-slate-50 p-2">
                {filteredOutOfStockProducts.length > 0 ? filteredOutOfStockProducts.map(product => {
                  const key = normalizeProductName(product.name)
                  return <label key={key} className="grid gap-2 rounded-lg border bg-white p-3 text-sm sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-center">
                    <span>{product.name}<span className="mt-1 block text-xs text-muted-foreground">الرصيد: {formatNumber(product.quantity)}</span></span>
                    <select value={resolveProductCategory(product) ?? ""}
                      onChange={event => assignCategory(product.name, event.target.value)}
                      disabled={!savedCategoriesReady}
                      className="rounded-lg border bg-white px-2 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50">
                      <option value="">غير مصنف</option>
                      {categoryOptions.map(category => <option key={category} value={category}>{category}</option>)}
                    </select>
                  </label>
                }) : <p className="rounded-lg border border-dashed bg-white p-4 text-center text-sm text-muted-foreground">
                  {uniqueOutOfStockProducts.length > 0 ? "لا توجد أصناف تطابق البحث." : "لا توجد أصناف بلا مخزون."}
                </p>}
              </div>
            </DialogContent>
          </Dialog>
          <Dialog open={lowStockDialogOpen} onOpenChange={setLowStockDialogOpen}>
            <DialogContent dir="rtl" className="max-w-3xl">
              <DialogHeader className="text-right sm:text-right">
                <DialogTitle>الأصناف قليلة المخزون</DialogTitle>
                <DialogDescription>
                  {lowStockProducts.length.toLocaleString("ar")} صنفاً، بأسماء فريدة عددها {uniqueLowStockProducts.length.toLocaleString("ar")}. اختر الأصناف التي تريد إضافتها لملف المتجر وصنّفها؛ المحدد غير المصنّف لن يدخل الملف.
                </DialogDescription>
              </DialogHeader>
              <p className="text-xs text-muted-foreground">
                تم اختيار {selectedLowStockCount.toLocaleString("ar")} اسماً لإضافته إلى الملف. التصنيف أو إلغاءه يُحفظ ويُطبق على كل الأصناف التي لها الاسم نفسه.
              </p>
              <label className="block text-xs font-medium">
                البحث بالاسم
                <input type="search" value={lowStockSearch}
                  onChange={event => setLowStockSearch(event.target.value)}
                  placeholder="اكتب اسم الصنف" className="mt-1.5 w-full rounded-lg border bg-white px-3 py-2" />
              </label>
              {categoryOptions.length === 0 && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                ارفع قالب المنتجات أو أضف تصنيفاً في «إدارة أسماء التصنيفات» لتصنيف الأصناف.
              </p>}
              <div className="max-h-[55vh] space-y-2 overflow-y-auto rounded-lg border bg-slate-50 p-2">
                {filteredLowStockProducts.length > 0 ? filteredLowStockProducts.map(product => {
                  const key = normalizeProductName(product.name)
                  return <div key={key} className="grid gap-2 rounded-lg border bg-white p-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto_16rem] sm:items-center">
                    <span>{product.name}<span className="mt-1 block text-xs text-muted-foreground">الرصيد: {formatNumber(product.quantity)}</span></span>
                    <label className="flex items-center gap-2 whitespace-nowrap text-xs">
                      <input type="checkbox"
                        checked={lowStockExportNames.has(key)}
                        onChange={() => toggleLowStockExport(product.name)}
                        disabled={!savedCategoriesReady}
                        className="h-4 w-4 rounded border-slate-300 disabled:cursor-not-allowed" />
                      إضافة للملف الجاهز
                    </label>
                    <select value={resolveProductCategory(product) ?? ""}
                      onChange={event => assignCategory(product.name, event.target.value)}
                      disabled={!savedCategoriesReady}
                      className="rounded-lg border bg-white px-2 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50">
                      <option value="">غير مصنف</option>
                      {categoryOptions.map(category => <option key={category} value={category}>{category}</option>)}
                    </select>
                  </div>
                }) : <p className="rounded-lg border border-dashed bg-white p-4 text-center text-sm text-muted-foreground">
                  {uniqueLowStockProducts.length > 0 ? "لا توجد أصناف تطابق البحث." : "لا توجد أصناف قليلة المخزون."}
                </p>}
              </div>
            </DialogContent>
          </Dialog>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {([
              ["name", "عمود اسم الصنف", true],
              ["quantity", "عمود الرصيد", true],
              ["salePrice", "سعر البيع", false],
              ["unit", "الوحدة", false],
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
          {sourceCategoryNames.length === 0 && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
            ارفع قالب المنتجات الذي يحتوي شيت «تصنيفات المتجر»؛ ستظهر تصنيفاته هنا وتُستخدم أرقامها في الملف الجاهز.
          </p>}
          {template && <p className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs leading-5 text-blue-900">
            سيتم تعبئة الاسم والسعر والمخزون والوحدة ورقمي «الفئة» و«تصنيف المتجر». تُضاف الوحدات الجديدة إلى شيت «الوحدات» وتُستخدم في صفوف المنتجات. تُضاف الفئات غير الموجودة إلى شيتاتها بأرقام جديدة فريدة، مع الإبقاء على الأرقام الموجودة؛ أنشئ أسماء الفئات الجديدة في منصة المتجر قبل الاستيراد. تُصدّر أصناف مخزون ٢٠ فأكثر تلقائياً؛ ويمكن اختيار أصناف مخزون ١ إلى ١٩ من نافذة «قليل المخزون» لإضافتها بعد تصنيفها. الأصناف التي مخزونها صفر أو أقل مستبعدة. {missingPriceCount > 0 && `استُبعد ${missingPriceCount.toLocaleString("ar")} صنفاً لعدم وجود سعر بيع.`}
          </p>}
          {unclassifiedProducts.length > 0 && <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
            <div>
              <h3 className="font-bold">بحاجة إلى تصنيفك ({unclassifiedProducts.length.toLocaleString("ar")})</h3>
              <p className="mt-1 text-xs leading-5">لم أتمكن من تحديد هذه الأصناف بثقة. اختر التصنيف المناسب لكل اسم. يمكنك تنزيل الأصناف المصنّفة فقط الآن، أو إكمال القائمة لتنزيل جميع الأصناف. الاختيار يطبق على كل صنف له الاسم نفسه، وتُعرض ٥٠٠ صنف كحد أقصى في الصفحة.</p>
            </div>
            <label className="block text-xs font-medium">
              البحث بالاسم
              <input type="search" value={unclassifiedProductSearch}
                onChange={event => {
                  setUnclassifiedProductSearch(event.target.value)
                  setCategoryReviewPage(0)
                }}
                placeholder="اكتب اسم الصنف" className="mt-1.5 w-full rounded-lg border bg-white px-3 py-2" />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              {filteredUnclassifiedProducts.length > 0 && <span>
                عرض {(currentCategoryReviewPage * CATEGORY_REVIEW_PAGE_SIZE + 1).toLocaleString("ar")}–{(currentCategoryReviewPage * CATEGORY_REVIEW_PAGE_SIZE + visibleUnclassifiedProducts.length).toLocaleString("ar")} من {filteredUnclassifiedProducts.length.toLocaleString("ar")}
              </span>}
              {categoryReviewPageCount > 1 && <div className="flex items-center gap-2">
                <button type="button" disabled={currentCategoryReviewPage === 0}
                  onClick={() => setCategoryReviewPage(currentCategoryReviewPage - 1)}
                  className="rounded-lg border bg-white px-3 py-1.5 disabled:cursor-not-allowed disabled:opacity-50">السابق</button>
                <span>صفحة {(currentCategoryReviewPage + 1).toLocaleString("ar")} من {categoryReviewPageCount.toLocaleString("ar")}</span>
                <button type="button" disabled={currentCategoryReviewPage >= categoryReviewPageCount - 1}
                  onClick={() => setCategoryReviewPage(currentCategoryReviewPage + 1)}
                  className="rounded-lg border bg-white px-3 py-1.5 disabled:cursor-not-allowed disabled:opacity-50">التالي</button>
              </div>}
            </div>
            <div className="max-h-96 space-y-2 overflow-y-auto">
              {visibleUnclassifiedProducts.length > 0 ? visibleUnclassifiedProducts.map(product => {
                const key = normalizeProductName(product.name)
                return <label key={key} className="grid gap-2 rounded-lg border border-amber-200 bg-white p-3 text-sm sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-center">
                  <span>{product.name}</span>
                  <select value={categoryOverrides[key] ?? ""} onChange={event =>
                    assignCategory(product.name, event.target.value)
                  } className="rounded-lg border bg-white px-2 py-2 text-xs">
                    <option value="">اختر تصنيفاً</option>
                    {categoryOptions.map(category => <option key={category} value={category}>{category}</option>)}
                  </select>
                </label>
              }) : <p className="rounded-lg border border-dashed border-amber-300 bg-white p-4 text-center text-sm">لا توجد أصناف تطابق البحث.</p>}
            </div>
          </div>}
          {classifiedProductNames.length > 0 && <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-bold">الأصناف التي تم تصنيفها</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  تم تصنيف {classifiedProducts.filter(product => product.category).length.toLocaleString("ar")} صنفاً ضمن {classifiedProductNames.length.toLocaleString("ar")} اسماً. يمكنك مراجعة التصنيف وتعديله؛ التعديل يطبق على كل الأصناف التي لها الاسم نفسه.
                </p>
              </div>
              <button type="button" onClick={cancelAllClassifications} disabled={!savedCategoriesReady}
                className="rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50">
                إلغاء تصنيف الكل
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-slate-700">
                البحث عن صنف
                <input type="search" value={classifiedProductSearch} onChange={event => setClassifiedProductSearch(event.target.value)}
                  placeholder="اكتب اسم الصنف" className="mt-1.5 w-full rounded-lg border bg-white px-3 py-2" />
              </label>
              <label className="text-xs font-medium text-slate-700">
                البحث عن التصنيف
                <input type="search" value={classifiedCategorySearch} onChange={event => setClassifiedCategorySearch(event.target.value)}
                  placeholder="اكتب اسم التصنيف لعرض أصنافه" className="mt-1.5 w-full rounded-lg border bg-white px-3 py-2" />
              </label>
            </div>
            <div className="max-h-96 overflow-y-auto rounded-lg border bg-white">
              {visibleClassifiedProducts.length > 0 ? <div className="divide-y">
                {visibleClassifiedProducts.map(product => {
                  const key = normalizeProductName(product.name)
                  return <div key={key} className="grid gap-2 p-3 text-sm sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-center">
                    <span>{product.name}</span>
                    <label className="text-xs text-muted-foreground">
                      التصنيف
                      <select value={product.category ?? ""} onChange={event =>
                        assignCategory(product.name, event.target.value)
                      } disabled={!savedCategoriesReady} className="mt-1 w-full rounded-lg border bg-white px-2 py-2 text-slate-900 disabled:cursor-not-allowed disabled:opacity-50">
                        {categoryOptions.map(category => <option key={category} value={category}>{category}</option>)}
                      </select>
                    </label>
                  </div>
                })}
              </div> : <p className="p-4 text-center text-sm text-muted-foreground">لا توجد أصناف تطابق البحث.</p>}
            </div>
            <p className="text-xs text-muted-foreground">المعروض {visibleClassifiedProducts.length.toLocaleString("ar")} من أصل {classifiedProductNames.length.toLocaleString("ar")} اسماً مصنفاً.</p>
          </div>}
          <section className="space-y-3 rounded-xl border bg-white p-4">
            <div>
              <h3 className="font-bold">إدارة أسماء التصنيفات</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">عدّل الأسماء أو أضف تصنيفاً جديداً. تُحفظ التغييرات في هذا المتصفح، وتُكتب الفئات المعدلة والجديدة في شيتات الفئات وتصنيفات المتجر عند تنزيل ملف المنتجات.</p>
            </div>
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {sourceCategoryNames.length === 0 && customCategoryNames.length === 0 && (
                <p className="rounded-lg border border-dashed bg-slate-50 p-3 text-xs text-muted-foreground">ارفع قالب المنتجات لقراءة تصنيفات المتجر وأرقامها.</p>
              )}
              {sourceCategoryNames.map(baseName => {
                const currentName = categoryLabelOverrides[baseName] ?? baseName
                const draftKey = `builtin:${baseName}`
                return <div key={baseName} className="grid gap-2 rounded-lg border bg-slate-50 p-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <label className="text-xs font-medium text-slate-700">
                    التصنيف
                    <input value={categoryDrafts[draftKey] ?? currentName}
                      onChange={event => setCategoryDrafts(previous => ({ ...previous, [draftKey]: event.target.value }))}
                      disabled={!savedCategoriesReady} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm disabled:opacity-50" />
                  </label>
                  <button type="button" onClick={() => renameSourceCategory(baseName, categoryDrafts[draftKey] ?? currentName)}
                    disabled={!savedCategoriesReady} className="self-end rounded-lg border bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50">
                    حفظ الاسم
                  </button>
                </div>
              })}
              {customCategoryNames.map((currentName, index) => {
                const draftKey = `custom:${index}`
                return <div key={`custom-${index}`} className="grid gap-2 rounded-lg border border-indigo-100 bg-indigo-50/40 p-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <label className="text-xs font-medium text-slate-700">
                    تصنيف مضاف
                    <input value={categoryDrafts[draftKey] ?? currentName}
                      onChange={event => setCategoryDrafts(previous => ({ ...previous, [draftKey]: event.target.value }))}
                      disabled={!savedCategoriesReady} className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm disabled:opacity-50" />
                  </label>
                  <button type="button" onClick={() => renameCustomCategory(index, categoryDrafts[draftKey] ?? currentName)}
                    disabled={!savedCategoriesReady} className="self-end rounded-lg border bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50">
                    حفظ الاسم
                  </button>
                </div>
              })}
            </div>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <label className="text-xs font-medium text-slate-700">
                إضافة تصنيف جديد
                <input value={newCategoryName} onChange={event => setNewCategoryName(event.target.value)}
                  disabled={!savedCategoriesReady} placeholder="اكتب اسم التصنيف" className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm disabled:opacity-50" />
              </label>
              <button type="button" onClick={addCustomCategory} disabled={!savedCategoriesReady}
                className="self-end rounded-lg bg-indigo-700 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50">
                إضافة تصنيف
              </button>
            </div>
            {categoryManagerError && <p role="alert" className="text-xs text-red-700">{categoryManagerError}</p>}
          </section>
          {lowStockProducts.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
              <h3 className="text-sm font-bold">قليل المخزون — مستبعدة افتراضياً من الملف ({lowStockProducts.length.toLocaleString("ar")})</h3>
              <p className="mt-1 text-xs">اختر الأصناف التي تريد إضافتها من نافذة «قليل المخزون»؛ لا يدخل الملف إلا الصنف المحدد والمصنّف.</p>
              <ul className="mt-2 grid gap-x-5 gap-y-1 text-xs sm:grid-cols-2">
                {lowStockProducts.slice(0, 20).map((product, index) => (
                  <li key={`${product.name}:${index}`} className="flex justify-between gap-3"><span className="truncate">{product.name}</span><b className="shrink-0 font-mono">{formatNumber(product.quantity)}</b></li>
                ))}
              </ul>
              {lowStockProducts.length > 20 && <p className="mt-2 text-xs">تظهر أول ٢٠ صنفاً؛ وباقي الأصناف قليلة المخزون: {(lowStockProducts.length - 20).toLocaleString("ar")}.</p>}
            </div>
          )}
          {outOfStockCount > 0 && <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            استُبعد {outOfStockCount.toLocaleString("ar")} صنفاً لأن مخزونها صفر أو أقل من ملف الإكسل؛ يمكنك مراجعة تصنيفاتها من العداد أعلاه.
          </p>}
          {storeFileProducts.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="bg-slate-50 text-xs"><th className="px-3 py-2 text-right">الصنف</th><th className="px-3 py-2 text-right">الرصيد</th><th className="px-3 py-2 text-right">سعر البيع</th><th className="px-3 py-2 text-right">الوحدة</th></tr></thead>
                <tbody>{storeFileProducts.slice(0, 8).map((product, index) => <tr key={`${product.name}:${index}`} className="border-t">
                  <td className="px-3 py-2">{product.name}</td><td className="px-3 py-2 font-mono">{formatNumber(product.quantity)}</td><td className="px-3 py-2 font-mono">{formatNumber(product.salePrice)}</td><td className="px-3 py-2">{product.unit || "—"}</td>
                </tr>)}</tbody>
              </table>
              {storeFileProducts.length > 8 && <p className="border-t bg-slate-50 px-3 py-2 text-center text-xs text-muted-foreground">معاينة أول ٨ أصناف من أصل {storeFileProducts.length.toLocaleString("ar")} في قائمة الملف.</p>}
            </div>
          )}
        </section>
      )}

      {template && <p className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-900">
        القالب جاهز: «{template.name}» · ستُحفظ شيتات القالب، وتُحدّث المنتجات وأرقام الفئات والوحدات.
      </p>}
      {priceTemplate && <section className="space-y-2 rounded-xl border border-amber-100 bg-amber-50/60 px-4 py-3 text-xs text-amber-950">
        <p>ملف منتجات المتجر جاهز: «{priceTemplate.name}». ستُطابق أسماء الأصناف مع كشف الأسعار الجديدة، ويُحدّث السعر فقط للمنتجات المطابقة؛ تبقى الأرقام والأسماء والمخزون والتصنيفات وبقية أوراق الملف كما هي.</p>
        {priceUpdatePlanState?.status === "ready" && <p>المنتجات المطابقة الجاهزة لتحديث السعر: {priceUpdatePlanState.plan.matches.length.toLocaleString("ar")}.</p>}
        {priceUpdatePlanState?.status === "error" && <p role="alert" className="text-red-700">{priceUpdatePlanState.message}</p>}
      </section>}

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {!savedCategoriesReady && <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">جار تحميل التصنيفات المحفوظة من هذا المتصفح…</p>}
      {categoryStorageError && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{categoryStorageError}</div>}
      {success && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><Check className="h-4 w-4" />{success}</div>}

      {source && template && (
        <section className="space-y-3 rounded-xl border bg-white p-4">
          <div className="space-y-2 border-b pb-3">
            <h2 className="font-semibold">ملف جديد جاهز للمتجر</h2>
            <p className="text-xs leading-5 text-muted-foreground">
              ملفات جاهزة بأوراق المنتجات والوحدات والفئات وتصنيفات المتجر، تحتوي الأصناف المصنّفة فقط وبحد أقصى {PRODUCT_BATCH_SIZE} صنفاً لكل ملف. رقم الفئة لكل منتج ٧ «سوبر ماركت»، ورقم تصنيف المتجر يطابق رقم التصنيف الذي اخترته من قائمة المتجر في القالب.
            </p>
            {classifiedProductBatchCount > 0 ? <div className="flex flex-wrap gap-2">
              {Array.from({ length: classifiedProductBatchCount }, (_, batchIndex) => {
                const count = Math.min(
                  PRODUCT_BATCH_SIZE,
                  classifiedExportProducts.length - batchIndex * PRODUCT_BATCH_SIZE,
                )
                return (
                  <button key={batchIndex} type="button" onClick={() => downloadClassifiedStoreWorkbook(batchIndex)} disabled={!savedCategoriesReady}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
                    <Download className="h-4 w-4" />القالب الجاهز {String(batchIndex + 1).padStart(2, "0")} · {count.toLocaleString("ar")} صنف
                  </button>
                )
              })}
            </div> : <p className="text-xs text-muted-foreground">لا توجد أصناف مصنّفة جاهزة للتنزيل.</p>}
          </div>
        </section>
      )}
      {source && priceTemplate && priceUpdatePlanState?.status === "ready" && (
        <section className="space-y-3 rounded-xl border bg-white p-4">
          <h2 className="font-semibold">مراجعة تحديث الأسعار</h2>
          <p className="text-xs text-muted-foreground">راجع السعر القديم والجديد لكل منتج مطابق قبل تنزيل الملف؛ تبقى بقية بيانات المنتجات كما هي.</p>
          <button type="button" onClick={() => setShowPriceUpdatePreview(true)} disabled={priceUpdatePlanState.plan.matches.length === 0}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50">
            مراجعة الأسعار · {priceUpdatePlanState.plan.matches.length.toLocaleString("ar")} منتج
          </button>
        </section>
      )}
      {showPriceUpdatePreview && priceUpdatePlanState?.status === "ready" && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
          role="presentation"
          onMouseDown={event => {
            if (event.target === event.currentTarget) setShowPriceUpdatePreview(false)
          }}
          onKeyDown={event => {
            if (event.key === "Escape") setShowPriceUpdatePreview(false)
          }}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="price-update-preview-title"
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b p-4 sm:p-5">
              <div>
                <h2 id="price-update-preview-title" className="text-lg font-bold">معاينة الأسعار قبل التحديث</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {priceUpdatePlanState.plan.matches.length.toLocaleString("ar")} منتج مطابق بالاسم. لن تتغير بيانات أخرى.
                </p>
              </div>
              <button type="button" onClick={() => setShowPriceUpdatePreview(false)} aria-label="إغلاق المعاينة"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                <X className="h-5 w-5" />
              </button>
            </header>
            <div className="overflow-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="sticky top-0 bg-slate-100 text-right text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-3">المنتج</th>
                    <th className="px-4 py-3">السعر القديم</th>
                    <th className="px-4 py-3">السعر الجديد</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {priceUpdatePlanState.plan.matches.map(match => {
                    const priceChanged = match.oldPrice !== match.newPrice
                    return <tr key={match.rowIndex}
                      className={priceChanged ? "bg-violet-50 hover:bg-violet-100" : "hover:bg-slate-50"}>
                      <td className={`px-4 py-3 ${priceChanged ? "font-semibold text-violet-900" : ""}`}>{match.productName}</td>
                      <td className="px-4 py-3 font-mono text-slate-600">
                        {match.oldPrice == null ? "—" : formatNumber(match.oldPrice)}
                      </td>
                      <td className={`px-4 py-3 font-mono font-semibold ${priceChanged ? "text-violet-800" : "text-slate-700"}`}>
                        {formatNumber(match.newPrice)}
                      </td>
                    </tr>
                  })}
                </tbody>
              </table>
            </div>
            <footer className="flex flex-wrap justify-end gap-2 border-t p-4">
              <button type="button" onClick={() => setShowPriceUpdatePreview(false)}
                className="rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-slate-50">
                رجوع
              </button>
              <button type="button" onClick={downloadPriceUpdate}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800">
                <Download className="h-4 w-4" />تنزيل ملف الأسعار المحدّث
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}
