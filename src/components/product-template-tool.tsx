"use client"

import { useMemo, useState } from "react"
import * as XLSX from "xlsx"
import { Check, Download, FileSpreadsheet, Upload } from "lucide-react"

const LOW_STOCK_THRESHOLD = 20
const PRICE_UPDATE_BATCH_SIZE = 500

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

type ProductRow = {
  name: string
  quantity: number
  salePrice: number
  unit: string
}

type PriceUpdateProduct = {
  product: ProductRow
  id: number
  comparisonPrice: unknown
  category: string
}

type PriceUpdatePlan = {
  rows: PriceUpdateProduct[]
  matchedCount: number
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

function buildTemplateWorkbook(template: TemplateFile, source: SourceFile, products: ProductRow[]): ArrayBuffer {
  const workbook = XLSX.read(template.data, { type: "array", cellDates: false })
  const categoryIds = categoryIdsForProducts(workbook, products)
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
  const unitsByKey = columns.unit >= 0 ? ensureUnitValues(workbook, products) : new Map<string, string>()
  const rows = products.map(product => {
    const row: unknown[] = Array(template.headers.length).fill("")
    const categoryName = classifyProduct(product.name)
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

function normalizeProductName(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLocaleLowerCase()
    .trim()
}

function classifyProduct(name: string): string {
  const normalizeCategoryText = (value: string) => normalizeProductName(value).replace(/[ة]/g, "ه").replace(/[ى]/g, "ي")
  const value = normalizeCategoryText(name)
  const contains = (words: string[]) => words.some(word => value.includes(normalizeCategoryText(word)))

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
  if (contains(["معلب", "معلبة", "معلبات", "مخلل", "زيتون شرائح", "زيتون حب", "فطر", "مشروم", "قلاية بندورة", "قلاية بندروة", "فلفل هريسة", "فلفل احمر بيونير", "فلفل احمر تنك", "متبل", "صلصة طماطم", "معجون بندورة"])) {
    return "المعلبات والمخللات"
  }
  if (contains(["بطاطا مجمدة", "خضار مجمدة", "مجمد", "مجمدة", "ايس كريم", "بوظة"])) return "المجمدات"
  if (contains(["فلفل اسود", "فلفل مطر", "شطة", "بهار", "بهارات", "كمون", "كركم", "قرفة", "هيل", "يانسون", "زعتر", "اوريجانو", "سماق", "ملح", "ماجي", "مرقة", "خميرة", "فجيتار", "دقة", "بكنج", "بكينج", "بيكنج", "فانيلا", "بذور", "كركديه", "مرمية", "ماء ورد", "ماء زهر", "نشا", "سمسم"])) {
    return "البهارات والتوابل ومستلزمات الخَبز"
  }
  if (contains(["خيار", "بندورة", "طماطم", "بطاطا", "بصل", "ثوم", "ثومة", "ليمون", "فليفلة", "فلفل سلطان", "فلفل بلدي", "فلفل اخضر", "فقوس", "جزر", "ملفوف", "كرنب", "زهرة", "قرنبيط", "باذنجان", "بذنجان", "كوسا", "خس", "جرجير", "بقدونس", "نعناع", "نعنع", "بطيخ", "شمام", "تفاح", "موز", "عنب", "برتقال", "مانجا", "جوافة", "افوكادو", "قشطة", "كستنه", "فجل", "قرع", "فراولة", "فريز", "رمان", "اناناس", "كمثرى", "خوخ", "مشمش", "كيوي", "انجاص", "فرسمونة", "ملوخية", "بامية", "بوملي", "سفرجل", "صنطروزة", "بلح", "تمر عنقود", "زبيب", "خضار", "فواكه"])) {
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
  if (contains(["شوكولاتة", "شوكولاته", "شوكلات", "شوكو", "بسكويت", "بسكوت", "كراكر", "ويفر", "كريم كراميل", "حلو", "جيلي", "حلوى", "حلاوة", "سكاكر", "كاندي", "علكة", "لبان", "شيبس", "شيبسي", "مقرمشات", "ذرة حمراء", "ليدن", "ماكنتوش", "برنجلز", "سناكس", "هوهوز", "مكسرات", "مكاديميا", "بزر", "بزر شمس", "فستق", "كاجو", "لوز", "كستنه", "كيك", "قرشلة", "قسماط", "كرواسون", "مولتو", "مصاص", "مارشملو", "مارشيملو", "نوجا", "معمول", "ترمس حلو", "حلقوم", "توكس", "نوتيلا", "جوز هند", "عسل", "تمر"])) {
    return "الحلويات والتسالي"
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
  return "مواد غذائية متنوعة"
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
  "الحلويات والتسالي",
  "المنظفات والورقيات",
  "العناية الشخصية والأطفال",
  "الأدوات المنزلية ومستلزمات المطبخ",
  "القرطاسية",
  "مواد غذائية متنوعة",
]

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
): Map<string, number> {
  const idsByName = new Map<string, number>()
  const usedIds = new Set<number>()
  let nextId = 0
  for (const row of table.rows.slice(table.headerRow + 1)) {
    const rawId = row[table.idColumn]
    const rawName = row[table.nameColumn]
    if (cellText(rawId) === "" && cellText(rawName) === "") continue
    const id = numericValue(rawId)
    if (id == null || !Number.isInteger(id) || id < 0) {
      throw new Error(`يوجد رقم فئة غير صالح في شيت «${table.sheetName}»: «${cellText(rawId)}».`)
    }
    if (usedIds.has(id)) throw new Error(`رقم الفئة ${id} مكرر في شيت «${table.sheetName}».`)
    usedIds.add(id)
    nextId = Math.max(nextId, id + 1)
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

  if (addedRows.length > 0) {
    const worksheet = XLSX.utils.aoa_to_sheet([...table.rows, ...addedRows])
    for (const property of ["!cols", "!rows", "!merges", "!sheetViews", "!sheetFormat", "!margins"] as const) {
      if (table.worksheet[property]) worksheet[property] = table.worksheet[property]
    }
    workbook.Sheets[table.sheetName] = worksheet
  }
  return idsByName
}

function categoryIdsForProducts(workbook: XLSX.WorkBook, products: ProductRow[]): {
  product: Map<string, number>
  store: Map<string, number>
} {
  const usedNames = new Set(products.map(product => classifyProduct(product.name)))
  const names = PRODUCT_CATEGORY_NAMES.filter(name => usedNames.has(name))
  const productCategories = readCategoryTable(workbook, ["الفئات", "التصنيفات"], ["رقم الفئة"], ["اسم الفئة"])
  const storeCategories = readCategoryTable(workbook, ["تصنيفات المتجر"], ["رقم التصنيف"], ["اسم التصنيف"], ["نوع التصنيف"])
  return {
    product: ensureCategoryIds(workbook, productCategories, names),
    store: ensureCategoryIds(workbook, storeCategories, names, "standard"),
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
  if (
    findHeaderIndex(template.headers, ["رقم المنتج"]) < 0 ||
    findHeaderIndex(template.headers, ["التصنيف"]) < 0
  ) {
    throw new Error("قالب تحديث الأسعار يجب أن يحتوي على عمودي «رقم المنتج» و«التصنيف».")
  }
  return template
}

function buildPriceUpdatePlan(template: TemplateFile, products: ProductRow[]): PriceUpdatePlan {
  const idColumn = findHeaderIndex(template.headers, ["رقم المنتج"])
  const nameColumn = findHeaderIndex(template.headers, ["اسم المنتج"])
  const comparisonPriceColumn = findHeaderIndex(template.headers, ["سعر المقارنة"])
  const sourceRows = XLSX.utils.sheet_to_json<unknown[]>(template.worksheet, {
    header: 1,
    defval: "",
    raw: true,
  })
  const existingByName = new Map<string, Array<{ id: number; comparisonPrice: unknown }>>()
  const usedIds = new Set<number>()
  let maxId = 0

  for (const row of sourceRows.slice(template.headerRow + 1)) {
    const rawId = row[idColumn]
    const rawName = row[nameColumn]
    if (cellText(rawId) === "" && cellText(rawName) === "") continue
    const id = numericValue(rawId)
    if (id == null || !Number.isInteger(id) || id < 0) {
      throw new Error(`يوجد رقم منتج غير صالح في القالب: «${cellText(rawId)}».`)
    }
    if (usedIds.has(id)) throw new Error(`رقم المنتج ${id} مكرر مسبقاً في القالب؛ أصلح القالب أولاً حتى لا يُحدّث منتجاً خاطئاً.`)
    usedIds.add(id)
    maxId = Math.max(maxId, id)
    const nameKey = normalizeProductName(rawName)
    if (!nameKey) continue
    const matches = existingByName.get(nameKey) ?? []
    matches.push({ id, comparisonPrice: comparisonPriceColumn >= 0 ? row[comparisonPriceColumn] : "" })
    existingByName.set(nameKey, matches)
  }

  const sourceNameCounts = new Map<string, number>()
  for (const product of products) {
    const key = normalizeProductName(product.name)
    sourceNameCounts.set(key, (sourceNameCounts.get(key) ?? 0) + 1)
  }

  let nextId = maxId + 1
  let matchedCount = 0
  const rows = products.map(product => {
    const nameKey = normalizeProductName(product.name)
    const existing = existingByName.get(nameKey)
    const canReuse = sourceNameCounts.get(nameKey) === 1 && existing?.length === 1
    let id: number
    let comparisonPrice: unknown = ""
    if (canReuse && existing) {
      id = existing[0].id
      comparisonPrice = existing[0].comparisonPrice
      matchedCount += 1
    } else {
      while (usedIds.has(nextId)) nextId += 1
      id = nextId
      usedIds.add(id)
      nextId += 1
    }
    return { product, id, comparisonPrice, category: classifyProduct(product.name) }
  })
  return { rows, matchedCount }
}

function buildPriceUpdateWorkbook(template: TemplateFile, products: PriceUpdateProduct[]): ArrayBuffer {
  const workbook = XLSX.read(template.data, { type: "array", cellDates: false })
  const idColumn = findHeaderIndex(template.headers, ["رقم المنتج"])
  const nameColumn = findHeaderIndex(template.headers, ["اسم المنتج"])
  const priceColumn = findHeaderIndex(template.headers, ["السعر"])
  const comparisonPriceColumn = findHeaderIndex(template.headers, ["سعر المقارنة"])
  const stockColumn = findHeaderIndex(template.headers, ["المخزون"])
  const unitColumn = findHeaderIndex(template.headers, ["الوحدة", "وحدة"])
  const categoryColumn = findHeaderIndex(template.headers, ["التصنيف"])
  const outputRows = products.map(product => {
    const row: unknown[] = Array(template.headers.length).fill("")
    row[idColumn] = product.id
    row[nameColumn] = product.product.name
    row[priceColumn] = product.product.salePrice
    if (comparisonPriceColumn >= 0) row[comparisonPriceColumn] = product.comparisonPrice
    if (stockColumn >= 0) row[stockColumn] = product.product.quantity
    if (unitColumn >= 0) row[unitColumn] = product.product.unit
    row[categoryColumn] = product.category
    return row
  })
  const worksheet = XLSX.utils.aoa_to_sheet([
    ...template.prefixRows,
    template.headers,
    ...outputRows,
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
  const [priceTemplate, setPriceTemplate] = useState<TemplateFile | null>(null)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

  const products = useMemo(() => source ? selectedProducts(source) : [], [source])
  const missingPriceCount = useMemo(() => source
    ? source.rows.filter(row =>
      cellText(row[source.columns.name]) &&
      numericValue(row[source.columns.salePrice]) == null
    ).length
    : 0, [source])
  const lowStockProducts = useMemo(() => products.filter(product =>
    product.quantity > 0 && product.quantity < LOW_STOCK_THRESHOLD
  ), [products])
  const exportProducts = useMemo(() => products.filter(product =>
    product.quantity <= 0 || product.quantity >= LOW_STOCK_THRESHOLD
  ), [products])
  const inStockCount = exportProducts.filter(product => product.quantity >= LOW_STOCK_THRESHOLD).length
  const outOfStockCount = exportProducts.length - inStockCount
  const categoryCounts = useMemo(() => exportProducts.reduce<Record<string, number>>((counts, product) => {
    const category = classifyProduct(product.name)
    counts[category] = (counts[category] ?? 0) + 1
    return counts
  }, {}), [exportProducts])
  const priceUpdatePlanState = useMemo<PriceUpdatePlanState | null>(() => {
    if (!source || !priceTemplate) return null
    try {
      return { status: "ready", plan: buildPriceUpdatePlan(priceTemplate, exportProducts) }
    } catch (cause) {
      return {
        status: "error",
        message: cause instanceof Error ? cause.message : "تعذر تجهيز دفعات تحديث الأسعار.",
      }
    }
  }, [source, priceTemplate, exportProducts])
  const priceUpdateBatchCount = priceUpdatePlanState?.status === "ready"
    ? Math.ceil(priceUpdatePlanState.plan.rows.length / PRICE_UPDATE_BATCH_SIZE)
    : 0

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

  const downloadProducts = () => {
    if (!source || !template) return
    setError("")
    setSuccess("")
    try {
      const data = buildTemplateWorkbook(template, source, exportProducts)
      const blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = "منتجات-بيت-الجملة-المتوفرة.xlsx"
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setSuccess(`تم تجهيز ${exportProducts.length.toLocaleString("ar")} صنف. أُخفي ${lowStockProducts.length.toLocaleString("ar")} صنفاً قليل المخزون (أقل من ${LOW_STOCK_THRESHOLD}).`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر إنشاء ملف المنتجات: ${cause.message}` : "تعذر إنشاء ملف المنتجات.")
    }
  }

  const downloadPriceUpdate = (batchIndex: number) => {
    if (!source || !priceTemplate || priceUpdatePlanState?.status !== "ready") return
    setError("")
    setSuccess("")
    try {
      const start = batchIndex * PRICE_UPDATE_BATCH_SIZE
      const batch = priceUpdatePlanState.plan.rows.slice(start, start + PRICE_UPDATE_BATCH_SIZE)
      const data = buildPriceUpdateWorkbook(priceTemplate, batch)
      const blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = `تحديث-أسعار-بيت-الجملة-${String(batchIndex + 1).padStart(2, "0")}.xlsx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setSuccess(`تم تنزيل الدفعة ${String(batchIndex + 1).padStart(2, "0")} وتحتوي ${batch.length.toLocaleString("ar")} صنفاً. أرقام المنتجات فريدة على مستوى جميع الدفعات، وتم التصنيف تلقائياً.`)
    } catch (cause) {
      setError(cause instanceof Error ? `تعذر إنشاء ملف تحديث الأسعار: ${cause.message}` : "تعذر إنشاء ملف تحديث الأسعار.")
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
            <p className="mt-1 text-sm text-muted-foreground">ارفع كشف الأصناف والقالب؛ تظهر الأصناف ذات مخزون ٢٠ فأكثر أولاً، ثم الأصناف بلا مخزون. الأصناف ذات المخزون من ١ إلى ١٩ تُخفى من الملف وتظهر في تنبيه قليل المخزون.</p>
          </div>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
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
        <label className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 bg-white p-5 transition-colors hover:border-amber-400 hover:bg-amber-50/30">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-amber-700" />٣. قالب تحديث الأسعار (اختياري)</span>
          <span className="mt-2 block text-xs text-muted-foreground">القالب الذي يحتوي عمودي «رقم المنتج» و«التصنيف»</span>
          <span className="mt-3 block truncate rounded-lg bg-slate-50 px-3 py-2 text-sm">{priceTemplate?.name ?? "اضغط لاختيار قالب تحديث الأسعار"}</span>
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
              <span className="rounded-xl bg-slate-100 px-3 py-2 text-slate-700">{outOfStockCount.toLocaleString("ar")} بلا مخزون</span>
              <span className="rounded-xl bg-amber-50 px-3 py-2 text-amber-800">{lowStockProducts.length.toLocaleString("ar")} قليل المخزون</span>
            </div>
          </div>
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
          {template && <p className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs leading-5 text-blue-900">
            سيتم تعبئة الاسم والسعر والمخزون والوحدة ورقمي «الفئة» و«تصنيف المتجر». تُضاف الوحدات الجديدة إلى شيت «الوحدات» وتُستخدم في صفوف المنتجات. تُضاف الفئات غير الموجودة إلى شيتاتها بأرقام جديدة فريدة، مع الإبقاء على الأرقام الموجودة؛ أنشئ أسماء الفئات الجديدة في منصة المتجر قبل الاستيراد. الأصناف ذات مخزون ٢٠ فأكثر تأتي أولاً، ثم الأصناف التي رصيدها صفر أو أقل، ويُخفى المخزون من ١ إلى ١٩. {missingPriceCount > 0 && `استُبعد ${missingPriceCount.toLocaleString("ar")} صنفاً لعدم وجود سعر بيع.`}
          </p>}
          {lowStockProducts.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
              <h3 className="text-sm font-bold">قليل المخزون — لن تُضاف هذه الأصناف إلى الملف ({lowStockProducts.length.toLocaleString("ar")})</h3>
              <ul className="mt-2 grid gap-x-5 gap-y-1 text-xs sm:grid-cols-2">
                {lowStockProducts.slice(0, 20).map((product, index) => (
                  <li key={`${product.name}:${index}`} className="flex justify-between gap-3"><span className="truncate">{product.name}</span><b className="shrink-0 font-mono">{formatNumber(product.quantity)}</b></li>
                ))}
              </ul>
              {lowStockProducts.length > 20 && <p className="mt-2 text-xs">تظهر أول ٢٠ صنفاً؛ وباقي الأصناف قليلة المخزون: {(lowStockProducts.length - 20).toLocaleString("ar")}.</p>}
            </div>
          )}
          {exportProducts.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="bg-slate-50 text-xs"><th className="px-3 py-2 text-right">الصنف</th><th className="px-3 py-2 text-right">الرصيد</th><th className="px-3 py-2 text-right">سعر البيع</th><th className="px-3 py-2 text-right">الوحدة</th></tr></thead>
                <tbody>{exportProducts.slice(0, 8).map((product, index) => <tr key={`${product.name}:${index}`} className="border-t">
                  <td className="px-3 py-2">{product.name}</td><td className="px-3 py-2 font-mono">{formatNumber(product.quantity)}</td><td className="px-3 py-2 font-mono">{formatNumber(product.salePrice)}</td><td className="px-3 py-2">{product.unit || "—"}</td>
                </tr>)}</tbody>
              </table>
              {exportProducts.length > 8 && <p className="border-t bg-slate-50 px-3 py-2 text-center text-xs text-muted-foreground">معاينة أول ٨ أصناف من أصل {exportProducts.length.toLocaleString("ar")} في الملف.</p>}
            </div>
          )}
        </section>
      )}

      {template && <p className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-900">
        القالب جاهز: «{template.name}» · سيتم تحديث شيت «{template.sheetName}» فقط، مع الإبقاء على شيتات الوحدات والفئات وتصنيفات المتجر.
      </p>}
      {priceTemplate && <section className="space-y-2 rounded-xl border border-amber-100 bg-amber-50/60 px-4 py-3 text-xs text-amber-950">
        <p>قالب تحديث الأسعار جاهز: «{priceTemplate.name}». ستُحفظ أرقام المنتجات ذات الأسماء المطابقة، وتُنشأ أرقام جديدة غير مكررة للباقي، مع إبقاء شيتات القالب الأخرى. كل ملف يحتوي على {PRICE_UPDATE_BATCH_SIZE} صنف كحد أقصى.</p>
        {priceUpdatePlanState?.status === "ready" && <p>عدد ملفات التحديث: {priceUpdateBatchCount.toLocaleString("ar")} · إجمالي الأصناف: {priceUpdatePlanState.plan.rows.length.toLocaleString("ar")}.</p>}
        {priceUpdatePlanState?.status === "error" && <p role="alert" className="text-red-700">{priceUpdatePlanState.message}</p>}
        {Object.keys(categoryCounts).length > 0 && <div className="flex flex-wrap gap-2">
          {Object.entries(categoryCounts).sort(([left], [right]) => left.localeCompare(right, "ar")).map(([category, count]) => (
            <span key={category} className="rounded-lg bg-white/80 px-2 py-1">{category}: {count.toLocaleString("ar")}</span>
          ))}
        </div>}
      </section>}

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {success && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><Check className="h-4 w-4" />{success}</div>}

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={downloadProducts} disabled={!source || !template}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-700 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-40">
          <Download className="h-4 w-4" />تنزيل ملف المنتجات المطابق للقالب
        </button>
      </div>
      {priceTemplate && priceUpdatePlanState?.status === "ready" && (
        <section className="space-y-3 rounded-xl border bg-white p-4">
          <h2 className="font-semibold">تنزيل دفعات تحديث الأسعار</h2>
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: priceUpdateBatchCount }, (_, batchIndex) => {
              const count = Math.min(
                PRICE_UPDATE_BATCH_SIZE,
                priceUpdatePlanState.plan.rows.length - batchIndex * PRICE_UPDATE_BATCH_SIZE,
              )
              return (
                <button key={batchIndex} type="button" onClick={() => downloadPriceUpdate(batchIndex)}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800">
                  <Download className="h-4 w-4" />الدفعة {String(batchIndex + 1).padStart(2, "0")} · {count.toLocaleString("ar")} صنف
                </button>
              )
            })}
          </div>
        </section>
      )}
    </main>
  )
}
