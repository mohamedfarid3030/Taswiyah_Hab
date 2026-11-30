const arabicStopWords = new Set([
  "الى", "ان", "انا", "انت", "انتم", "او", "اي", "اين", "بعد", "بين", "تلك", "ثم", "حتى",
  "هذا", "هذه", "ذلك", "عند", "على", "عن", "في", "قد", "كان", "كانت", "كل", "كما", "لا",
  "لدى", "لم", "لن", "له", "لها", "ما", "مع", "من", "هو", "هي", "هم", "هن", "هناك", "و",
  "واحد", "وهي", "وهو", "ولا", "يا", "يكون", "يتم",
])

const englishStopWords = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "can", "for", "from",
  "had", "has", "have", "he", "her", "his", "i", "in", "into", "is", "it", "its", "may",
  "more", "most", "not", "of", "on", "or", "our", "she", "should", "that", "the", "their",
  "them", "there", "these", "they", "this", "those", "to", "was", "were", "will", "with",
  "would", "you", "your",
])

function normalizeToken(token: string) {
  return token
    .normalize("NFKC")
    .toLocaleLowerCase("ar")
    .replace(/[\u064b-\u065f\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
}

function getTokens(text: string) {
  return (text.match(/[\p{L}\p{M}][\p{L}\p{M}'’\-]*/gu) ?? [])
    .map(value => ({ value, normalized: normalizeToken(value) }))
}

function isStopWord(token: string) {
  return arabicStopWords.has(token) || englishStopWords.has(token)
}

export function extractFrequentTerms(text: string, limit = 20): Array<{ term: string; count: number }> {
  const tokens = getTokens(text)
  const counts = new Map<string, { term: string; count: number; phrase: boolean }>()
  const meaningful = tokens.map(token =>
    !isStopWord(token.normalized) && (token.normalized.length > 2 || /^[A-Z]{2,}$/u.test(token.value)),
  )

  tokens.forEach((token, index) => {
    if (meaningful[index]) {
      const current = counts.get(token.normalized)
      counts.set(token.normalized, {
        term: current?.term ?? token.value,
        count: (current?.count ?? 0) + 1,
        phrase: false,
      })
    }

    const next = tokens[index + 1]
    if (!next || !meaningful[index] || !meaningful[index + 1]) return
    const normalized = `${token.normalized} ${next.normalized}`
    const current = counts.get(normalized)
    counts.set(normalized, {
      term: current?.term ?? `${token.value} ${next.value}`,
      count: (current?.count ?? 0) + 1,
      phrase: true,
    })
  })

  return [...counts.values()]
    .filter(({ phrase, count }) => !phrase || count > 1)
    .sort((left, right) =>
      right.count * (right.phrase ? 1.25 : 1) - left.count * (left.phrase ? 1.25 : 1) ||
      right.term.length - left.term.length,
    )
    .slice(0, limit)
    .map(({ term, count }) => ({ term, count }))
}

function splitSentences(text: string) {
  return (text.match(/[^.!?؟؛\n]+[.!?؟؛]*/gu) ?? []).map(sentence => sentence.trim()).filter(Boolean)
}

export function summarizeTextLocally(text: string): string {
  const sentences = splitSentences(text)
  if (!sentences.length) return "لم أجد جملاً قابلة للتلخيص."

  const termCounts = new Map(extractFrequentTerms(text, 100)
    .filter(({ term }) => !term.includes(" "))
    .map(({ term, count }) => [normalizeToken(term), count]))
  const desiredCount = Math.min(5, sentences.length, Math.max(2, Math.ceil(sentences.length * 0.2)))
  const ranked = sentences.map((sentence, index) => {
    const terms = getTokens(sentence).map(token => token.normalized).filter(token => !isStopWord(token))
    const score = terms.reduce((total, term) => total + Math.log1p(termCounts.get(term) ?? 0), 0)
    return { sentence, index, score: score / Math.sqrt(Math.max(terms.length, 1)) }
  })
  const selected = ranked
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, desiredCount)
    .sort((left, right) => left.index - right.index)

  return [
    "ملخص استخراجي محلي — أبرز الجمل كما وردت في النص:",
    "",
    ...selected.map(({ sentence }) => `• ${sentence}`),
  ].join("\n")
}

export function analyzeTextLocally(
  text: string,
  extracted?: { rows: number; facts: number; contacts: number },
): string {
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? []
  const sentences = splitSentences(text)
  const paragraphs = text.split(/\n\s*\n/gu).filter(paragraph => paragraph.trim())
  const numbers = text.match(/[0-9٠-٩]+(?:[.,٬٫][0-9٠-٩]+)*/gu) ?? []
  const terms = extractFrequentTerms(text, 8)

  return [
    "تحليل وصفي محلي — لا يُرسل النص ولا يستنتج معلومات غير مكتوبة:",
    `الأحرف: ${text.length.toLocaleString("ar")}`,
    `الكلمات: ${words.length.toLocaleString("ar")}`,
    `الجمل: ${sentences.length.toLocaleString("ar")}`,
    `الفقرات: ${paragraphs.length.toLocaleString("ar")}`,
    `القيم الرقمية: ${numbers.length.toLocaleString("ar")}`,
    ...(extracted ? [
      `صفوف الجداول المستخرجة: ${extracted.rows.toLocaleString("ar")}`,
      `القيم المالية المكتشفة: ${extracted.facts.toLocaleString("ar")}`,
      `جهات الاتصال المكتشفة: ${extracted.contacts.toLocaleString("ar")}`,
    ] : []),
    "",
    "أكثر المصطلحات تكراراً:",
    ...(terms.length ? terms.map(({ term, count }) => `• ${term} (${count})`) : ["• لم تظهر مصطلحات متكررة بوضوح."]),
  ].join("\n")
}

export function listTermsLocally(text: string): string {
  const terms = extractFrequentTerms(text)
  return [
    "مصطلحات مستخرجة محلياً حسب التكرار — لا يتضمن هذا التحليل ترجمة أو فهماً دلالياً:",
    "",
    ...(terms.length
      ? terms.map(({ term, count }, index) => `${index + 1}. ${term} — ${count}`)
      : ["لم أجد مصطلحات واضحة بعد استبعاد الكلمات الشائعة."]),
  ].join("\n")
}
