import { GlobalWorkerOptions, getDocument } from "pdfjs-dist"
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"
import { createWorker, PSM } from "tesseract.js"

GlobalWorkerOptions.workerSrc = pdfWorkerUrl
GlobalWorkerOptions.workerPort ??= new Worker(pdfWorkerUrl, { type: "module" })

export type CustomerBalancePdfWord = {
  text: string
  confidence: number
  x: number
  y: number
  width: number
  height: number
}

export type CustomerBalancePdfPage = {
  pageNumber: number
  width: number
  height: number
  words: CustomerBalancePdfWord[]
}

export type CustomerBalancePdfRecord = {
  customerNumber: string
  name: string
  balance: number
  balanceDirection: "receivable" | "payable" | "unspecified"
  confidence: number
}

type HeaderLayout = {
  numberX: number
  nameX: number
  balanceX: number
  headerY: number
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/[ى]/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, "")
}

function getHeaderLayout(page: CustomerBalancePdfPage): HeaderLayout | null {
  const lines: CustomerBalancePdfWord[][] = []
  for (const word of [...page.words].sort((left, right) => left.y - right.y)) {
    const centerY = word.y + word.height / 2
    let line = lines.find(candidate => {
      const lineY = candidate.reduce((sum, item) => sum + item.y + item.height / 2, 0) / candidate.length
      return Math.abs(lineY - centerY) <= Math.max(12, word.height * 0.7)
    })
    if (!line) {
      line = []
      lines.push(line)
    }
    line.push(word)
  }

  let best: { layout: HeaderLayout; score: number } | null = null
  for (const line of lines) {
    const lineText = normalizeText(line.map(word => word.text).join(" "))
    if (/رقمالصفحة|pagenumber/.test(lineText)) continue
    const candidates = {
      number: line.filter(word => /^(?:ال)?رقم$|^(?:customer|account)number$|^(?:no|number)$/.test(normalizeText(word.text))),
      name: line.filter(word => /^(?:ال)?بيان$|^(?:ال)?اسم$|^(?:customer|client)name$|^(?:name|description)$/.test(normalizeText(word.text))),
      balance: line.filter(word => /^(?:ال)?رصيد$|^balance$/.test(normalizeText(word.text))),
    }
    for (const number of candidates.number) {
      for (const name of candidates.name) {
        for (const balance of candidates.balance) {
          const numberX = number.x + number.width / 2
          const nameX = name.x + name.width / 2
          const balanceX = balance.x + balance.width / 2
          const centerY = (number.y + name.y + balance.y) / 3
          if (new Set([Math.round(numberX), Math.round(nameX), Math.round(balanceX)]).size < 3) continue
          if (Math.min(Math.abs(numberX - nameX), Math.abs(nameX - balanceX)) < page.width * 0.035) continue
          const confidence = (number.confidence + name.confidence + balance.confidence) / 3
          const score = confidence - centerY / page.height * 20
          if (!best || score > best.score) best = { layout: { numberX, nameX, balanceX, headerY: centerY }, score }
        }
      }
    }
  }
  return best?.layout ?? null
}

function groupLines(words: CustomerBalancePdfWord[]): CustomerBalancePdfWord[][] {
  const lines: CustomerBalancePdfWord[][] = []
  for (const word of [...words].sort((left, right) => left.y + left.height / 2 - (right.y + right.height / 2))) {
    const centerY = word.y + word.height / 2
    let line = lines.find(candidate => {
      const lineY = candidate.reduce((sum, item) => sum + item.y + item.height / 2, 0) / candidate.length
      return Math.abs(lineY - centerY) <= Math.max(10, word.height * 0.65)
    })
    if (!line) {
      line = []
      lines.push(line)
    }
    line.push(word)
  }
  return lines
}

function parseCustomerNumber(words: CustomerBalancePdfWord[]): string {
  const value = words
    .sort((left, right) => left.x - right.x)
    .map(word => word.text)
    .join("")
    .normalize("NFKC")
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[^\d]/g, "")
  return /^\d{1,12}$/.test(value) && Number(value) > 0 ? value : ""
}

function parseBalance(words: CustomerBalancePdfWord[]): Pick<CustomerBalancePdfRecord, "balance" | "balanceDirection"> | null {
  const orderedWords = [...words].sort((left, right) => left.x - right.x)
  const raw = orderedWords.map(word => word.text).join(" ")
  const isParenthesizedNegative = /^\s*\(.*\)\s*$/.test(raw)
  const normalizedDigits = raw
    .normalize("NFKC")
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[−﹣]/g, "-")
    .replace(/[٬،]/g, ",")
    .replace(/٫/g, ".")
  const numeric = normalizedDigits.replace(/[^\d.,+-]/g, "").trim()
  if (!/\d/.test(numeric)) return null
  const amountText = numeric.includes(",") && numeric.includes(".")
    ? numeric.lastIndexOf(",") > numeric.lastIndexOf(".")
      ? numeric.replace(/\./g, "").replace(",", ".")
      : numeric.replace(/,/g, "")
    : numeric.replace(/,/g, "")
  const amount = Number(amountText)
  if (!Number.isFinite(amount)) return null
  const marker = normalizeText(raw)
  const balanceDirection = /^(?:م|m)|(?:م|m)$/.test(marker)
    ? "receivable"
    : /^(?:د|d)|(?:د|d)$/.test(marker)
      ? "payable"
      : amount < 0 || isParenthesizedNegative ? "payable" : "unspecified"
  return { balance: Math.abs(amount), balanceDirection }
}

export function parseCustomerBalancePdfPages(pages: CustomerBalancePdfPage[]): CustomerBalancePdfRecord[] {
  const records: CustomerBalancePdfRecord[] = []
  let activeLayout: HeaderLayout | null = null

  for (const page of pages) {
    activeLayout = getHeaderLayout(page) ?? activeLayout
    if (!activeLayout) continue
    const { numberX, nameX, balanceX, headerY } = activeLayout
    const numberBoundary = (numberX + nameX) / 2
    const nameBalanceBoundary = (nameX + balanceX) / 2
    const balanceWidth = Math.abs(nameX - balanceX) * 0.6
    const balanceMinX = Math.min(balanceX - balanceWidth, nameBalanceBoundary)
    const balanceMaxX = Math.max(balanceX + balanceWidth, nameBalanceBoundary)

    for (const line of groupLines(page.words)) {
      const lineY = line.reduce((sum, word) => sum + word.y + word.height / 2, 0) / line.length
      if (lineY <= headerY + 10) continue
      const numberWords = line.filter(word => numberX > nameX ? word.x + word.width / 2 >= numberBoundary : word.x + word.width / 2 <= numberBoundary)
      const nameWords = line.filter(word => {
        const x = word.x + word.width / 2
        return x > Math.min(numberBoundary, nameBalanceBoundary) && x < Math.max(numberBoundary, nameBalanceBoundary)
      })
      const balanceWords = line.filter(word => {
        const x = word.x + word.width / 2
        return x >= balanceMinX && x <= balanceMaxX
      })
      const customerNumber = parseCustomerNumber(numberWords)
      const balance = parseBalance(balanceWords)
      const name = nameWords
        .sort((left, right) => right.x - left.x)
        .map(word => word.text)
        .join(" ")
        .replace(/[|:؛،,]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
      if (!customerNumber || !balance || !/\p{L}/u.test(name) || /^(?:المجموع|الاجمالي|اجمالي|total)$/i.test(normalizeText(name))) continue
      const confidenceWords = [...numberWords, ...nameWords, ...balanceWords]
      const confidence = confidenceWords.reduce((sum, word) => sum + word.confidence, 0) / confidenceWords.length
      records.push({ customerNumber, name, ...balance, confidence })
    }
  }
  return records
}

export async function readCustomerBalancePdf(
  file: File,
  onProgress?: (status: string, progress: number) => void,
): Promise<CustomerBalancePdfRecord[]> {
  onProgress?.("جارٍ فتح ملف PDF...", 0)
  const pdf = await getDocument({ data: await file.arrayBuffer() }).promise
  if (pdf.numPages > 50) throw new Error("ملف PDF يتجاوز حد القراءة الآمنة (50 صفحة). قسّم الملف ثم أعد رفعه.")

  const pages: CustomerBalancePdfPage[] = []
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined
  let activePageNumber = 0
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      onProgress?.(`جاري تجهيز الصفحة ${pageNumber} من ${pdf.numPages}...`, Math.round((pageNumber - 1) / pdf.numPages * 100))
      const page = await pdf.getPage(pageNumber)
      const viewport = page.getViewport({ scale: 2 })
      const content = await page.getTextContent()
      const textItems = content.items.flatMap(item => "str" in item && item.str.trim() ? [item] : [])
      const pageText = textItems.map(item => item.str).join(" ")
      const recognizedHeaders = pageText.match(/رقم|الرقم|البيان|الرصيد|المدة|الجوال|فاتورة|سند|balance|customer/gi)?.length ?? 0
      let words: CustomerBalancePdfWord[]

      if (recognizedHeaders >= 3 && pageText.length >= 100) {
        words = textItems.flatMap(item => {
          const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
          const width = item.width * viewport.scale
          const height = Math.max(1, Math.abs(item.transform[3] * viewport.scale))
          const tokens = item.str.trim().split(/\s+/)
          const totalCharacters = tokens.reduce((sum, token) => sum + token.length, 0)
          let offset = 0
          return tokens.map(token => {
            const tokenWidth = width * token.length / totalCharacters
            const word = {
              text: token,
              confidence: 100,
              x: Math.max(0, item.dir === "rtl" ? x - offset - tokenWidth : x + offset),
              y: Math.max(0, y - height),
              width: tokenWidth,
              height,
            }
            offset += tokenWidth
            return word
          })
        })
      } else {
        activePageNumber = pageNumber
        if (!worker) {
          onProgress?.("جارٍ تحميل محرك التعرف على النص...", Math.round((pageNumber - 1) / pdf.numPages * 100))
          worker = await createWorker("ara+eng", 1, {
            logger: message => {
              if (message.status === "recognizing text" && typeof message.progress === "number") {
                onProgress?.(`جارٍ التعرف على النص في الصفحة ${activePageNumber}...`, Math.round(((activePageNumber - 1 + message.progress) / pdf.numPages) * 100))
              } else if (message.status) {
                onProgress?.(`تهيئة محرك OCR: ${message.status}...`, Math.round((activePageNumber - 1) / pdf.numPages * 100))
              }
            },
          })
          await worker.setParameters({
            tessedit_pageseg_mode: PSM.AUTO,
            preserve_interword_spaces: "1",
          })
        }
        const canvas = document.createElement("canvas")
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const context = canvas.getContext("2d")
        if (!context) throw new Error("تعذر تجهيز صفحة PDF المصورة للقراءة.")
        onProgress?.(`جارٍ تجهيز الصورة للصفحة ${pageNumber}...`, Math.round((pageNumber - 1) / pdf.numPages * 100))
        await page.render({ canvasContext: context, viewport }).promise
        onProgress?.(`جارٍ استخراج بيانات الصفحة ${pageNumber}...`, Math.round((pageNumber - 1) / pdf.numPages * 100))
        const { data } = await worker.recognize(canvas, {}, { blocks: true })
        const recognizedWords = (data.blocks ?? [])
          .flatMap(block => block.paragraphs)
          .flatMap(paragraph => paragraph.lines)
          .flatMap(line => line.words)
        words = recognizedWords
          .filter(word => word.text.trim())
          .map(word => ({
            text: word.text.trim(),
            confidence: word.confidence,
            x: word.bbox.x0,
            y: word.bbox.y0,
            width: word.bbox.x1 - word.bbox.x0,
            height: word.bbox.y1 - word.bbox.y0,
          }))
      }

      pages.push({ pageNumber, width: viewport.width, height: viewport.height, words })
      onProgress?.(`تمت قراءة الصفحة ${pageNumber} من ${pdf.numPages}`, Math.round(pageNumber / pdf.numPages * 100))
    }
  } finally {
    await worker?.terminate()
    await pdf.destroy()
  }

  const records = parseCustomerBalancePdfPages(pages)
  if (!records.length) {
    throw new Error("لم أتمكن من استخراج أرقام الزبائن والأسماء والأرصدة من هذا PDF. لم يتم تحديث أي رصيد؛ استخدم ملف Excel أو PDF أوضح.")
  }
  return records
}
