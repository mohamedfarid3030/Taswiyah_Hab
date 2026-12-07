function normalizeValue(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value)
    .normalize("NFKC")
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[\u064b-\u065f\u0670\u0640\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

function rowKey(row: Record<string, unknown>, headers: string[]): string {
  const values = headers.map(header => normalizeValue(row[header]));
  if (!values.some(Boolean)) return "";
  return JSON.stringify(values);
}

export function appendUniqueRows(
  existingHeaders: string[],
  existingRows: Record<string, unknown>[],
  incomingRows: Record<string, unknown>[],
): { rows: Record<string, unknown>[]; addedCount: number } {
  const headers = existingHeaders.length
    ? existingHeaders
    : Array.from(new Set([...existingRows, ...incomingRows].flatMap(row => Object.keys(row))));
  const seen = new Set(existingRows.map(row => rowKey(row, headers)).filter(Boolean));
  const rows: Record<string, unknown>[] = [];

  for (const row of incomingRows) {
    const key = rowKey(row, headers);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    rows.push(row);
  }

  return { rows, addedCount: rows.length };
}
