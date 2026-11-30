import { Router, type Request, type Response } from "express";
import { logger } from "../lib/logger";

const router: ReturnType<typeof Router> = Router();
const requestCounts = new Map<string, { count: number; resetAt: number }>();
const requestWindowMilliseconds = 60 * 60 * 1000;
const requestLimit = 30;
const maximumTextLength = 5000;
const maximumSegmentBytes = 450;

type LanguagePair = "ar|en" | "en|ar";

function reserveRequest(address: string): boolean {
  const now = Date.now();
  let current = requestCounts.get(address);
  if (current && current.resetAt <= now) {
    requestCounts.delete(address);
    current = undefined;
  }
  if (current && current.count >= requestLimit) return false;
  if (!current) {
    if (requestCounts.size >= 10000) {
      for (const [client, entry] of requestCounts) if (entry.resetAt <= now) requestCounts.delete(client);
    }
    if (requestCounts.size >= 10000) return false;
    requestCounts.set(address, { count: 1, resetAt: now + requestWindowMilliseconds });
  } else {
    current.count++;
  }
  return true;
}

function splitIntoSegments(text: string): string[] {
  const segments: string[] = [];
  const encoder = new TextEncoder();
  const sections = text.split(/(\n{2,})/u);

  for (const section of sections) {
    if (/^\n{2,}$/u.test(section)) {
      segments.push(section);
      continue;
    }

    let current = "";
    const tokens = section.match(/\S+\s*/gu) ?? [];
    for (const token of tokens) {
      if (encoder.encode(token).length > maximumSegmentBytes) {
        for (const character of Array.from(token)) {
          if (encoder.encode(current + character).length > maximumSegmentBytes && current.trim()) {
            segments.push(current.trim());
            current = "";
          }
          current += character;
        }
      } else if (encoder.encode(current + token).length > maximumSegmentBytes && current.trim()) {
        segments.push(current.trim());
        current = token.trimStart();
      } else {
        current += token;
      }
    }
    if (current.trim()) segments.push(current.trim());
  }

  return segments;
}

router.post("/documents/translate", async (request: Request, response: Response) => {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    response.status(400).json({ error: "صيغة طلب الترجمة غير صالحة." });
    return;
  }

  const { text, direction, consent } = request.body as {
    text?: string;
    direction?: string;
    consent?: boolean;
  };
  if (consent !== true) {
    response.status(400).json({ error: "يجب الموافقة على إرسال النص إلى خدمة الترجمة الخارجية." });
    return;
  }
  if (typeof text !== "string" || !text.trim() || Array.from(text).length > maximumTextLength) {
    response.status(400).json({ error: "النص مطلوب وبحد أقصى 5,000 حرف لكل طلب." });
    return;
  }
  if (direction !== "ar-en" && direction !== "en-ar") {
    response.status(400).json({ error: "اختر الترجمة من العربية إلى الإنجليزية أو العكس." });
    return;
  }
  if (!reserveRequest(request.ip || "unknown")) {
    response.status(429).json({ error: "تم بلوغ حد طلبات الترجمة مؤقتاً. حاول بعد ساعة." });
    return;
  }

  const languagePair: LanguagePair = direction === "ar-en" ? "ar|en" : "en|ar";
  let translatedText = "";
  try {
    for (const segment of splitIntoSegments(text)) {
      if (/^\n{2,}$/u.test(segment)) {
        translatedText += segment;
        continue;
      }

      const endpoint = new URL("https://api.mymemory.translated.net/get");
      endpoint.searchParams.set("q", segment);
      endpoint.searchParams.set("langpair", languagePair);
      const upstream = await fetch(endpoint, { signal: AbortSignal.timeout(20_000) });
      if (!upstream.ok) {
        logger.error({ status: upstream.status }, "Translation provider request failed");
        response.status(502).json({ error: "تعذر الاتصال بخدمة الترجمة الخارجية." });
        return;
      }
      const payload = await upstream.json() as {
        responseStatus?: number;
        responseData?: { translatedText?: string };
      };
      if (payload.responseStatus !== 200 || typeof payload.responseData?.translatedText !== "string" || !payload.responseData.translatedText.trim()) {
        logger.error({ status: payload.responseStatus }, "Translation provider returned an unsupported result");
        response.status(502).json({ error: "تعذر ترجمة النص. ربما انتهى الحد اليومي لخدمة الترجمة." });
        return;
      }
      if (translatedText && !translatedText.endsWith("\n")) translatedText += " ";
      translatedText += payload.responseData.translatedText.trim();
    }

    response.json({ translatedText });
  } catch (cause) {
    logger.error({ err: cause }, "Document translation request failed");
    response.status(502).json({ error: "تعذر الاتصال بخدمة الترجمة أو انتهت مهلة الطلب." });
  }
});

export default router;
