"use client"

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react"
import { BellRing, Calculator, ChevronLeft, Copy, History, X } from "lucide-react"
import { LoginScreen } from "./login-screen"
import { AppSidebar, type ViewId } from "./app-sidebar"
import { ProfileView } from "./profile-view"
import { SettingsView } from "./settings-view"
import { UserGuideView } from "./user-guide-view"
import { SafetyLockOverlay, type BlockedAction } from "./safety-lock-overlay"
import App from "./reconciliation-app"
import { AccountStatementProcessor } from "./account-statement-processor"
import { DocumentStudio } from "./document-studio"
import { UserFilesView } from "./user-files-view"
import { DataIngestionHub } from "./data-ingestion-hub"
import { WeeklyReportDashboard } from "./weekly-report-dashboard"
import { AdminUsersView } from "./admin-users-view"
import { CustomerBalances, type MissingCustomerPolicy } from "./customer-balances"
import { CustomerNotes } from "./customer-notes"
import { FuelManagement } from "./fuel-management"
import { EmployeePayroll } from "./employee-payroll"
import { TransfersManagement } from "./transfers-management"
import { CashboxFinance } from "./cashbox-finance"
import { CashVouchers } from "./cash-vouchers"
import { SalesInvoice } from "./sales-invoice"
import { ProductTemplateTool } from "./product-template-tool"
import { ProductComparisonTool } from "./product-comparison-tool"
import { AttendanceManagement } from "./attendance-management"
import { AccountingManagement } from "./accounting-management"
import { VisaReconciliation } from "./visa-reconciliation"
import { useGlobalLoading } from "./global-loading"
import { readSafetyAudit, SAFETY_AUDIT_LIMIT, SAFETY_LOCK_KEY, type SafetyAuditEntry, verifySafetyActivationPassword, verifySafetyUnlockPassword, writeSafetyAudit } from "../lib/safety-audit"
import { centralLogout, centralSession, centralStorageEnabled, centralStorageGet, centralStorageSet, type CentralUser } from "../lib/central-storage"
import { DASHBOARD_DESIGN_STORAGE_KEY, type DashboardDesign } from "../lib/dashboard-design"

const VIEW_LABELS: Record<ViewId, string> = {
  home: "الصفحة الرئيسية",
  fuel: "منصة المحروقات",
  payroll: "كشف رواتب الموظفين",
  attendance: "الحضور والانصراف",
  transfers: "منصة الحوالات",
  cashbox: "الصندوق المالي",
  cashVouchers: "سندات القبض والصرف",
  salesInvoice: "منصة الفواتير",
  visaReconciliation: "مطابقة الفيزا",
  productTemplate: "تجهيز ملف المنتجات",
  baytWholesale: "منصة بيت الجملة",
  productComparison: "مقارنة المنتجات",
  customers: "دليل الزبائن",
  suppliers: "دليل الموردين",
  accounts: "دليل الحسابات والقيود",
  customerBalances: "أرصدة الزبائن",
  customerNotes: "ملاحظات وتذكيرات",
  documentStudio: "المستندات الذكية",
  recon: "أدوات التسوية",
  assistant: "مساعد المطابقة",
  manual: "المطابقة اليدوية",
  report: "تقرير الفروقات",
  weeklyReport: "التقرير الأسبوعي الشامل",
  splitTool: "تسوية حوالات وفواتير متعددة",
  batchCutoff: "تجميع فترة التعطل",
  clearing: "تسكير السندات",
  processor: "معالج الكشوفات",
  guide: "دليل المستخدم",
  files: "ملفاتي",
  ingestion: "مركز رفع البيانات",
  adminUsers: "إدارة المستخدمين",
  profile: "الملف الشخصي",
  settings: "الإعدادات",
}

function isViewId(value: string | null): value is ViewId {
  return value !== null && Object.prototype.hasOwnProperty.call(VIEW_LABELS, value)
}

function initialViewFromLocation(): ViewId {
  const requestedView = new URLSearchParams(window.location.search).get("view")
  return isViewId(requestedView) ? requestedView : "recon"
}

function removeTypedSafetyCommandPrefix(target: EventTarget | null, typedPrefix: string) {
  if (!typedPrefix) return

  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    if (!target.value.endsWith(typedPrefix)) return

    const valueSetter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(target),
      "value",
    )?.set
    valueSetter?.call(target, target.value.slice(0, -typedPrefix.length))
    target.dispatchEvent(new Event("input", { bubbles: true }))
  }
}

function formatCalculatorNumber(value: number) {
  if (!Number.isFinite(value)) return "خطأ"
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 8,
  }).format(value)
}

function calculateExpression(input: string) {
  const normalized = input
    .replace(/[×]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/,/g, "")
    .trim()

  if (!normalized) return null
  const supportedCharacters = /^[0-9+\-*/^!().,%\s]+$/
  if (!supportedCharacters.test(normalized)) throw new Error("تحتوي العملية على رموز غير مدعومة")

  let position = 0
  const peek = () => normalized[position]
  const skipSpaces = () => {
    while (peek() && /\s/.test(peek())) position++
  }
  const factorial = (value: number) => {
    if (!Number.isInteger(value) || value < 0 || value > 170) {
      throw new Error("العاملية تحتاج رقمًا صحيحًا من 0 إلى 170")
    }
    let result = 1
    for (let index = 2; index <= value; index++) result *= index
    return result
  }
  const parsePrimary = (): number => {
    skipSpaces()
    if (peek() === "(") {
      position++
      const value = parseExpression()
      skipSpaces()
      if (peek() !== ")") throw new Error("قوس حسابي غير مكتمل")
      position++
      return value
    }
    const start = position
    while (peek() && /[0-9.]/.test(peek())) position++
    if (start === position) throw new Error("الصيغة الحسابية غير صحيحة")
    const value = Number(normalized.slice(start, position))
    if (!Number.isFinite(value)) throw new Error("الرقم غير صالح")
    return value
  }
  const parseUnary = (): number => {
    skipSpaces()
    if (peek() === "+" || peek() === "-") {
      const sign = peek()
      position++
      const value = parseUnary()
      return sign === "-" ? -value : value
    }
    return parsePower()
  }
  const parsePower = (): number => {
    let value = parsePostfix()
    skipSpaces()
    if (peek() === "^") {
      position++
      value = value ** parseUnary()
    }
    return value
  }
  const parsePostfix = (): number => {
    let value = parsePrimary()
    while (true) {
      skipSpaces()
      if (peek() === "%") {
        position++
        value /= 100
      } else if (peek() === "!") {
        position++
        value = factorial(value)
      } else break
    }
    return value
  }
  const parseTerm = (): { value: number; percentage: boolean } => {
    const termStart = position
    let value = parseUnary()
    while (true) {
      skipSpaces()
      if (peek() === "*") {
        position++
        value *= parseUnary()
      } else if (peek() === "/") {
        position++
        const divisor = parseUnary()
        if (divisor === 0) throw new Error("لا يمكن القسمة على صفر")
        value /= divisor
      } else break
    }
    const termText = normalized.slice(termStart, position).trim()
    const percentage = termText.endsWith("%")
      && !/[*/^]/.test(termText)
      && termText !== "%"
    return { value, percentage }
  }
  const parseExpression = (): number => {
    let value = parseTerm().value
    while (true) {
      skipSpaces()
      if (peek() === "+") {
        position++
        const right = parseTerm()
        value += right.percentage ? value * right.value : right.value
      } else if (peek() === "-") {
        position++
        const right = parseTerm()
        value -= right.percentage ? value * right.value : right.value
      } else break
    }
    return value
  }

  const value = parseExpression()
  skipSpaces()
  if (position !== normalized.length) throw new Error("الصيغة الحسابية غير مكتملة")
  if (!Number.isFinite(value)) throw new Error("النتيجة غير صالحة")
  return value
}

const CALCULATOR_THEMES = {
  cyan: {
    label: "فيروزي فاخر",
    accent: "#0891b2",
    accentDark: "#155e75",
    accentSoft: "#ecfeff",
    header: "linear-gradient(135deg, #0f172a 0%, #164e63 100%)",
    display: "linear-gradient(145deg, #020617 0%, #0f172a 100%)",
  },
  gold: {
    label: "ذهب ملكي",
    accent: "#b45309",
    accentDark: "#78350f",
    accentSoft: "#fffbeb",
    header: "linear-gradient(135deg, #1c1917 0%, #78350f 100%)",
    display: "linear-gradient(145deg, #1c1917 0%, #292524 100%)",
  },
  emerald: {
    label: "زمردي أنيق",
    accent: "#059669",
    accentDark: "#065f46",
    accentSoft: "#ecfdf5",
    header: "linear-gradient(135deg, #052e2b 0%, #065f46 100%)",
    display: "linear-gradient(145deg, #052e2b 0%, #134e4a 100%)",
  },
  violet: {
    label: "بنفسجي ملكي",
    accent: "#7c3aed",
    accentDark: "#5b21b6",
    accentSoft: "#f5f3ff",
    header: "linear-gradient(135deg, #1e1b4b 0%, #6d28d9 100%)",
    display: "linear-gradient(145deg, #17132f 0%, #312e81 100%)",
  },
  rose: {
    label: "وردي فخم",
    accent: "#e11d48",
    accentDark: "#9f1239",
    accentSoft: "#fff1f2",
    header: "linear-gradient(135deg, #4c1d35 0%, #9f1239 100%)",
    display: "linear-gradient(145deg, #2f1020 0%, #4c1d35 100%)",
  },
  midnight: {
    label: "ليلي كحلي",
    accent: "#2563eb",
    accentDark: "#1e3a8a",
    accentSoft: "#eff6ff",
    header: "linear-gradient(135deg, #020617 0%, #1e3a8a 100%)",
    display: "linear-gradient(145deg, #020617 0%, #172554 100%)",
  },
} as const

type CalculatorThemeKey = keyof typeof CALCULATOR_THEMES

function FloatingCalculator({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [expression, setExpression] = useState("")
  const [result, setResult] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [history, setHistory] = useState<Array<{ expression: string; result: number }>>([])
  const [themesOpen, setThemesOpen] = useState(false)
  const [themeKey, setThemeKey] = useState<CalculatorThemeKey>(() => {
    const stored = localStorage.getItem("taswiyah_calculator_theme")
    return stored && stored in CALCULATOR_THEMES ? stored as CalculatorThemeKey : "cyan"
  })
  const [draftThemeKey, setDraftThemeKey] = useState<CalculatorThemeKey>(themeKey)
  const [blurAmount, setBlurAmount] = useState(() => {
    const stored = Number(localStorage.getItem("taswiyah_calculator_blur") ?? "2")
    return Number.isFinite(stored) ? Math.min(12, Math.max(0, stored)) : 2
  })
  const [allowBackgroundInteraction, setAllowBackgroundInteraction] = useState(
    () => localStorage.getItem("taswiyah_calculator_passthrough") === "1",
  )
  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("taswiyah_calculator_position") || "null")
      return stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)
        ? stored
        : { x: Math.max(12, window.innerWidth - 402), y: 48 }
    } catch {
      return { x: Math.max(12, window.innerWidth - 402), y: 48 }
    }
  })
  const draggingRef = useRef<{ offsetX: number; offsetY: number } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const theme = CALCULATOR_THEMES[themesOpen ? draftThemeKey : themeKey]

  useEffect(() => {
    if (!open) return
    const timeout = window.setTimeout(() => inputRef.current?.focus(), 50)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if (!event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "a") {
        event.preventDefault()
        setExpression("")
        setResult(null)
        setError("")
        setHistory([])
        inputRef.current?.focus()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [open, onClose])

  if (!open) return null

  const updateBlurAmount = (value: number) => {
    setBlurAmount(value)
    localStorage.setItem("taswiyah_calculator_blur", String(value))
  }
  const updateBackgroundInteraction = (enabled: boolean) => {
    setAllowBackgroundInteraction(enabled)
    localStorage.setItem("taswiyah_calculator_passthrough", enabled ? "1" : "0")
  }
  const updateTheme = (key: CalculatorThemeKey) => {
    setThemeKey(key)
    localStorage.setItem("taswiyah_calculator_theme", key)
    setDraftThemeKey(key)
    setThemesOpen(false)
  }
  const toggleThemes = () => {
    if (!themesOpen) setDraftThemeKey(themeKey)
    setThemesOpen(current => !current)
  }

  const append = (value: string) => {
    setExpression(current => `${current}${value}`)
    setError("")
    inputRef.current?.focus()
  }
  const evaluate = () => {
    try {
      const value = calculateExpression(expression)
      if (value === null) return
      setResult(value)
      setError("")
      setHistory(current => [
        { expression, result: value },
        ...current,
      ].slice(0, 8))
    } catch (cause) {
      setResult(null)
      setError(cause instanceof Error ? cause.message : "تعذر حساب العملية")
    }
  }
  const copyResult = async () => {
    if (result === null) return
    try {
      await navigator.clipboard.writeText(formatCalculatorNumber(result).replace(/,/g, ""))
    } catch {
      setError("تعذر نسخ النتيجة")
    }
  }
  const keys = [
    "(", ")", "%", "A",
    "7", "8", "9", "÷",
    "4", "5", "6", "×",
    "1", "2", "3", "−",
    "C", "0", ".", "+",
  ]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="floating-calculator-title"
      className={`fixed inset-0 z-[220] ${allowBackgroundInteraction ? "pointer-events-none" : "pointer-events-auto"}`}
      style={{
        backgroundColor: allowBackgroundInteraction ? "transparent" : "rgba(15, 23, 42, 0.16)",
        backdropFilter: `blur(${blurAmount}px)`,
      }}
      onMouseDown={event => {
        if (!allowBackgroundInteraction && event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="absolute w-[390px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[28px] border border-cyan-100 bg-white shadow-[0_24px_80px_rgba(15,23,42,0.28)] pointer-events-auto"
        style={{ left: position.x, top: position.y, borderColor: `${theme.accent}33` }}
        dir="rtl"
      >
        <header
          className="flex cursor-move touch-none select-none items-center justify-between border-b border-white/10 px-5 py-4 text-white"
          style={{ background: theme.header }}
          onPointerDown={event => {
            if ((event.target as HTMLElement).closest("button")) return
            const rect = event.currentTarget.parentElement?.getBoundingClientRect()
            draggingRef.current = {
              offsetX: event.clientX - (rect?.left ?? position.x),
              offsetY: event.clientY - (rect?.top ?? position.y),
            }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={event => {
            if (!draggingRef.current) return
            const width = 390
            const nextX = Math.min(
              window.innerWidth - width - 12,
              Math.max(12, event.clientX - draggingRef.current.offsetX),
            )
            const nextY = Math.min(
              window.innerHeight - 120,
              Math.max(12, event.clientY - draggingRef.current.offsetY),
            )
            setPosition({ x: nextX, y: nextY })
          }}
          onPointerUp={event => {
            if (!draggingRef.current) return
            draggingRef.current = null
            event.currentTarget.releasePointerCapture(event.pointerId)
            const rect = event.currentTarget.parentElement?.getBoundingClientRect()
            if (rect) localStorage.setItem("taswiyah_calculator_position", JSON.stringify({ x: rect.left, y: rect.top }))
          }}
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-300/20">
              <Calculator className="h-5 w-5" />
            </span>
            <div>
              <h2 id="floating-calculator-title" className="text-sm font-extrabold">آلة حاسبة سريعة</h2>
              <p className="mt-0.5 text-[10px] text-cyan-100/70">Alt + C للإغلاق والفتح</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleThemes}
              aria-expanded={themesOpen}
              aria-label="تعديل ثيم الآلة"
              title="ثيم الآلة"
              className="flex h-9 items-center gap-2 rounded-xl px-2.5 text-xs font-bold text-white ring-1 ring-white/15 hover:bg-white/10"
            >
              <span className="h-4 w-4 rounded-full border-2 border-white/70" style={{ background: theme.accent }} />
              ثيم الآلة
            </button>
            <button type="button" onClick={onClose} aria-label="إغلاق الآلة الحاسبة" className="rounded-xl p-2 text-slate-300 hover:bg-white/10 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>

        <div className="p-4">
          {themesOpen && (
            <div className="mb-3 rounded-2xl border border-slate-100 bg-white p-3 shadow-lg" dir="rtl">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-600">اختر ثيم الآلة</span>
                <span className="text-[10px] font-bold" style={{ color: theme.accent }}>{theme.label}</span>
              </div>
              <div className="grid grid-cols-6 gap-2">
                {(Object.entries(CALCULATOR_THEMES) as Array<[CalculatorThemeKey, (typeof CALCULATOR_THEMES)[CalculatorThemeKey]]>).map(([key, option]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setDraftThemeKey(key)}
                    title={option.label}
                    aria-label={option.label}
                    className="relative h-11 rounded-xl border-2 transition hover:-translate-y-0.5 active:scale-95"
                    style={{
                      borderColor: draftThemeKey === key ? option.accent : "#e2e8f0",
                      background: option.header,
                      boxShadow: draftThemeKey === key ? `0 0 0 3px ${option.accentSoft}` : "none",
                    }}
                  >
                    {draftThemeKey === key && (
                      <span className="absolute inset-0 flex items-center justify-center text-sm font-black text-white">✓</span>
                    )}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => updateTheme(draftThemeKey)}
                className="mt-3 w-full rounded-xl px-3 py-2 text-xs font-bold text-white"
                style={{ background: `linear-gradient(135deg, ${theme.accent}, ${theme.accentDark})` }}
              >
                حفظ
              </button>
            </div>
          )}
          <div className="mb-3 rounded-2xl border border-white/10 p-4 text-white shadow-inner" style={{ background: theme.display }}>
            <input
              ref={inputRef}
              value={expression}
              onChange={event => {
                setExpression(event.target.value.replace(/[^0-9+*\/^!().,%×÷−–—\s-]/g, ""))
                setResult(null)
                setError("")
              }}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  evaluate()
                }
              }}
              dir="ltr"
              inputMode="decimal"
              placeholder="0"
              className="w-full border-0 bg-transparent text-right font-mono text-xl font-bold outline-none placeholder:text-slate-600"
            />
            <div className="mt-3 flex min-h-10 items-center justify-between border-t border-white/10 pt-3">
              <span className="text-[10px] text-slate-400">النتيجة</span>
              <div className="flex items-center gap-2">
                {result !== null && (
                  <button type="button" onClick={() => void copyResult()} title="نسخ النتيجة" className="rounded-lg p-1.5 hover:bg-white/10" style={{ color: theme.accentSoft }}>
                    <Copy className="h-4 w-4" />
                  </button>
                )}
                <strong className="font-mono text-2xl" style={{ color: error ? "#f87171" : theme.accentSoft }}>
                  {error ? "خطأ" : result === null ? "0" : formatCalculatorNumber(result)}
                </strong>
              </div>
            </div>
          </div>
          {error && <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}

          <div className="mb-3 grid gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3">
            <div className="flex items-center gap-3">
              <label htmlFor="calculator-blur" className="shrink-0 text-[11px] font-bold text-slate-600">الغباش</label>
              <input
                id="calculator-blur"
                type="range"
                min="0"
                max="12"
                step="1"
                value={blurAmount}
                onChange={event => updateBlurAmount(Number(event.target.value))}
                className="h-1.5 flex-1 accent-cyan-700"
              />
              <span className="w-8 text-left font-mono text-[11px] font-bold text-cyan-700">{blurAmount}</span>
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-3 text-[11px] font-bold text-slate-600">
              <span>التفاعل مع خلفية التطبيق</span>
              <input
                type="checkbox"
                checked={allowBackgroundInteraction}
                onChange={event => updateBackgroundInteraction(event.target.checked)}
                className="h-4 w-4 accent-cyan-700"
              />
            </label>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {keys.map(key => {
              const operator = ["÷", "×", "−", "+", "%"].includes(key)
              const actionKey = key === "C" || key === "A"
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    if (key === "C") {
                      setExpression("")
                      setResult(null)
                      setError("")
                    } else if (key === "A") {
                      setExpression("")
                      setResult(null)
                      setError("")
                      setHistory([])
                    } else if (key === "⌫") {
                      setExpression(current => current.slice(0, -1))
                      setResult(null)
                      setError("")
                    } else if (key === "÷") append("/")
                    else if (key === "×") append("*")
                    else if (key === "−") append("-")
                    else append(key)
                  }}
                  className={`h-12 rounded-2xl text-base font-extrabold transition active:scale-[0.96] ${
                    actionKey
                      ? "border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200"
                      : operator
                        ? "text-white shadow-sm"
                        : "border border-slate-200 bg-white text-slate-900 shadow-sm"
                  }`}
                  style={operator ? { background: `linear-gradient(135deg, ${theme.accentDark}, ${theme.accent})` } : undefined}
                >
                  {key === "⌫" ? "⌫" : key}
                </button>
              )
            })}
          </div>
          <button type="button" onClick={evaluate} className="mt-2 h-13 w-full rounded-2xl text-base font-black text-white shadow-lg transition active:scale-[0.99]" style={{ background: `linear-gradient(135deg, ${theme.accent}, ${theme.accentDark})`, boxShadow: `0 12px 30px ${theme.accent}33` }}>
            =
          </button>

          {history.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <div className="mb-2 text-[10px] font-bold text-slate-500">آخر العمليات</div>
              <div className="max-h-28 space-y-1 overflow-y-auto">
                {history.map((item, index) => (
                  <button
                    type="button"
                    key={`${item.expression}-${index}`}
                    onClick={() => {
                      setExpression(item.expression)
                      setResult(item.result)
                      setError("")
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50"
                  >
                    <span dir="ltr" className="text-slate-500">{item.expression}</span>
                    <strong dir="ltr" className="font-mono" style={{ color: theme.accent }}>{formatCalculatorNumber(item.result)}</strong>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

export function AppShell() {
  const [ready, setReady] = useState(false)
  const [username, setUsername] = useState<string | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [centralAuthError, setCentralAuthError] = useState("")
  const [centralStorageError, setCentralStorageError] = useState("")
  const [customerPolicyError, setCustomerPolicyError] = useState("")
  const [view, setView] = useState<ViewId>(initialViewFromLocation)
  const [sidebarActiveView, setSidebarActiveView] = useState<ViewId>(initialViewFromLocation)
  const [viewRefreshVersions, setViewRefreshVersions] = useState<Partial<Record<ViewId, number>>>({})
  const [dashboardDesign, setDashboardDesign] = useState<DashboardDesign>(() => {
    const stored = localStorage.getItem(DASHBOARD_DESIGN_STORAGE_KEY)
    return stored === "modern" || stored === "shapes" ? stored : "classic"
  })
  const [customerReminderCount, setCustomerReminderCount] = useState(0)
  const [customerBalanceHistoryCount, setCustomerBalanceHistoryCount] = useState(0)
  const [balanceHistoryRequest, setBalanceHistoryRequest] = useState(0)
  const [memoReminderCount, setMemoReminderCount] = useState(0)
  const [customerMissingPolicy, setCustomerMissingPolicy] = useState<MissingCustomerPolicy>("keep_zero")
  const [customerPolicyReady, setCustomerPolicyReady] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [safetyLocked, setSafetyLocked] = useState(false)
  const [calculatorOpen, setCalculatorOpen] = useState(false)
  const [auditEntries, setAuditEntries] = useState<SafetyAuditEntry[]>([])
  const auditEntriesRef = useRef<SafetyAuditEntry[]>([])
  const safetyPasswordSequence = useRef({ value: "", lastKeyAt: 0 })
  const customerPolicyStorageKey = `customer_balances_missing_policy:${(username ?? "").normalize("NFKC").trim().toLocaleLowerCase("en-US")}`

  useGlobalLoading(!ready, "جاري تجهيز التطبيق...")
  useEffect(() => setSidebarActiveView(view), [view])
  useGlobalLoading(
    ready && view === "settings" && !customerPolicyReady && !customerPolicyError,
    "جاري تحميل إعدادات الحساب...",
  )

  useEffect(() => {
    if (!username) {
      setCustomerPolicyReady(false)
      return
    }
    let active = true
    setCustomerPolicyReady(false)
    const loadPolicy = async () => {
      try {
        const stored = centralStorageEnabled
          ? await centralStorageGet<MissingCustomerPolicy>(customerPolicyStorageKey)
          : localStorage.getItem(customerPolicyStorageKey)
        if (!active) return
        setCustomerMissingPolicy(stored === "hide_keep_history" ? "hide_keep_history" : "keep_zero")
      } catch (cause) {
        if (active) {
          setCustomerMissingPolicy("keep_zero")
          setCustomerPolicyError(cause instanceof Error ? `تعذر تحميل إعدادات أرصدة الزبائن: ${cause.message}` : "تعذر تحميل إعدادات أرصدة الزبائن.")
        }
      } finally {
        if (active) setCustomerPolicyReady(true)
      }
    }
    void loadPolicy()
    return () => { active = false }
  }, [customerPolicyStorageKey, username])

  const changeCustomerMissingPolicy = async (policy: MissingCustomerPolicy) => {
    try {
      if (centralStorageEnabled) {
        await centralStorageSet(customerPolicyStorageKey, policy)
      } else {
        localStorage.setItem(customerPolicyStorageKey, policy)
      }
      setCustomerMissingPolicy(policy)
      setCustomerPolicyError("")
    } catch (cause) {
      setCustomerPolicyError(cause instanceof Error ? `تعذر حفظ إعدادات أرصدة الزبائن: ${cause.message}` : "تعذر حفظ إعدادات أرصدة الزبائن.")
    }
  }

  const changeDashboardDesign = (design: DashboardDesign) => {
    localStorage.setItem(DASHBOARD_DESIGN_STORAGE_KEY, design)
    setDashboardDesign(design)
  }

  const appendAuditEntries = (entries: Array<Omit<SafetyAuditEntry, "id" | "occurredAt">>) => {
    if (!entries.length) return
    const stamped = entries.map(entry => ({
      ...entry,
      id: `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
      occurredAt: new Date().toISOString(),
    }))
    const combined = [...stamped, ...auditEntriesRef.current]
    const pending = combined.filter(entry => entry.kind === "blocked" && !entry.reviewedAt)
    const recent = combined
      .filter(entry => entry.kind !== "blocked" || !!entry.reviewedAt)
      .slice(0, Math.max(0, SAFETY_AUDIT_LIMIT - pending.length))
    const next = [...pending, ...recent].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    auditEntriesRef.current = next
    setAuditEntries(next)
    writeSafetyAudit(next)
  }

  const recordBlockedAction = (attempt: BlockedAction) => {
    appendAuditEntries([{ ...attempt, kind: "blocked" }])
  }

  const recordSafeActivities = (activities: string[], screen: string) => {
    appendAuditEntries(activities.map(detail => ({
      kind: "safe" as const,
      screen,
      action: "مطابقة آمنة محفوظة",
      detail,
    })))
  }

  useEffect(() => {
    let active = true
    const initialize = async () => {
      if (centralStorageEnabled) {
        try {
          const user = await centralSession()
          if (active) {
            setUsername(user?.username ?? null)
            setIsAdmin(user?.role === "admin")
          }
        } catch (cause) {
          if (active) setCentralAuthError(cause instanceof Error ? cause.message : "تعذر الاتصال بخادم تسجيل الدخول.")
        }
      } else {
        try {
          const raw = localStorage.getItem("recon_auth")
          if (raw) {
            setUsername((JSON.parse(raw) as { username: string }).username)
            setIsAdmin(true)
          }
        } catch {
          /* ignore */
        }
      }
      try {
        setCollapsed(localStorage.getItem("recon_sidebar_collapsed") === "1")
      } catch {
        /* ignore */
      }
      const savedAudit = readSafetyAudit()
      auditEntriesRef.current = savedAudit
      setAuditEntries(savedAudit)
      try {
        setSafetyLocked(localStorage.getItem(SAFETY_LOCK_KEY) === "1")
      } catch {
        setSafetyLocked(false)
      }
      if (active) setReady(true)
    }
    void initialize()
    return () => { active = false }
  }, [])

  useEffect(() => {
    const showStorageError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      setCentralStorageError(detail || "تعذر حفظ البيانات في قاعدة البيانات المركزية.")
    }
    window.addEventListener("central-storage-error", showStorageError)
    const clearStorageError = () => setCentralStorageError("")
    window.addEventListener("central-storage-recovered", clearStorageError)
    return () => {
      window.removeEventListener("central-storage-error", showStorageError)
      window.removeEventListener("central-storage-recovered", clearStorageError)
    }
  }, [])

  useEffect(() => {
    if (!auditEntries.some(entry => entry.kind === "blocked" && !entry.reviewedAt)) return
    const remindBeforeClose = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = "توجد حركات غير آمنة لم تتم مراجعتها."
    }
    window.addEventListener("beforeunload", remindBeforeClose)
    return () => window.removeEventListener("beforeunload", remindBeforeClose)
  }, [auditEntries])

  const activateSafetyLock = useCallback(() => {
    try {
      localStorage.setItem(SAFETY_LOCK_KEY, "1")
    } catch {
      /* Keep the in-memory lock active if storage is unavailable. */
    }
    setSafetyLocked(true)
  }, [])

  useEffect(() => {
    if (!ready || !username || safetyLocked) {
      safetyPasswordSequence.current = { value: "", lastKeyAt: 0 }
      return
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && target.closest("[data-safety-unlock]")) return
      if (event.ctrlKey || event.altKey || event.metaKey || event.key.length !== 1) {
        safetyPasswordSequence.current = { value: "", lastKeyAt: 0 }
        return
      }

      const now = Date.now()
      const previous = safetyPasswordSequence.current
      const value = now - previous.lastKeyAt > 15_000 ? event.key : `${previous.value}${event.key}`.slice(-128)
      safetyPasswordSequence.current = { value, lastKeyAt: now }

      for (let start = 0; start < value.length; start++) {
        const candidate = value.slice(start)
        if (!candidate.startsWith("@") || !verifySafetyActivationPassword(candidate.slice(1))) continue
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()

        const typedPrefix = candidate.slice(0, -event.key.length)
        removeTypedSafetyCommandPrefix(target, typedPrefix)

        safetyPasswordSequence.current = { value: "", lastKeyAt: 0 }
        activateSafetyLock()
        return
      }
    }

    const handlePaste = (event: ClipboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("[data-safety-unlock]")) return
      const pastedText = event.clipboardData?.getData("text") ?? ""
      if (!pastedText.startsWith("@") || !verifySafetyActivationPassword(pastedText.slice(1))) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      safetyPasswordSequence.current = { value: "", lastKeyAt: 0 }
      activateSafetyLock()
    }

    window.addEventListener("keydown", handleKeyDown, true)
    window.addEventListener("paste", handlePaste, true)
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true)
      window.removeEventListener("paste", handlePaste, true)
    }
  }, [ready, username, safetyLocked, activateSafetyLock])

  useEffect(() => {
    if (!ready || !username || safetyLocked) return
    const handleCalculatorShortcut = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyC") {
        event.preventDefault()
        event.stopPropagation()
        setCalculatorOpen(current => !current)
        return
      }
      if (!event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyS") {
        const target = event.target
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return
        event.preventDefault()
        event.stopPropagation()
        setView("settings")
      }
    }
    window.addEventListener("keydown", handleCalculatorShortcut, true)
    return () => window.removeEventListener("keydown", handleCalculatorShortcut, true)
  }, [ready, username, safetyLocked])

  const unlockSafety = (password: string) => {
    if (!password.startsWith("#") || !verifySafetyUnlockPassword(password.slice(1))) {
      recordBlockedAction({ screen: "خط الأمان", action: "محاولة فك القفل", detail: "كلمة المرور غير صحيحة." })
      return false
    }
    try {
      localStorage.removeItem(SAFETY_LOCK_KEY)
    } catch {
      /* The in-memory lock can still be removed for this session. */
    }
    setSafetyLocked(false)
    return true
  }

  const changeLoginPassword = (password: string) => {
    try {
      const raw = localStorage.getItem("recon_credentials")
      const stored = raw ? JSON.parse(raw) as { username?: unknown; password?: unknown } : null
      const credentials = {
        username: typeof stored?.username === "string" ? stored.username : username ?? "admin",
        password,
      }
      localStorage.setItem("recon_credentials", JSON.stringify(credentials))
    } catch (error) {
      console.error("تعذر تغيير كلمة مرور تسجيل الدخول:", error)
      throw new Error("تعذر حفظ كلمة المرور في هذا المتصفح.")
    }
  }

  const markAuditReviewed = () => {
    const reviewedAt = new Date().toISOString()
    const next = auditEntriesRef.current.map(entry =>
      entry.kind === "blocked" && !entry.reviewedAt ? { ...entry, reviewedAt } : entry
    )
    auditEntriesRef.current = next
    setAuditEntries(next)
    writeSafetyAudit(next)
  }

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem("recon_sidebar_collapsed", next ? "1" : "0")
      } catch {
        /* ignore */
      }
      if (next) setHovering(false)
      return next
    })
  }

  const handleLogout = () => {
    if (centralStorageEnabled) {
      void centralLogout().catch(error => console.error("تعذر إنهاء جلسة الدخول المركزية:", error))
    } else {
      localStorage.removeItem("recon_auth")
    }
    setUsername(null)
    setIsAdmin(false)
    setView("recon")
  }

  const navigateFromSidebar = useCallback((nextView: ViewId) => {
    const alreadySelected = nextView === sidebarActiveView
    if (nextView === view || alreadySelected) {
      setViewRefreshVersions(current => ({ ...current, [nextView]: (current[nextView] ?? 0) + 1 }))
    }
    const url = new URL(window.location.href)
    url.searchParams.set("view", nextView)
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
    setView(nextView)
    setSidebarActiveView(nextView)
  }, [sidebarActiveView, view])

  if (!ready) return null
  if (!username) return <LoginScreen onLogin={(user: CentralUser) => { setCentralAuthError(""); setUsername(user.username); setIsAdmin(user.role === "admin") }} initialError={centralAuthError} />
  const sidebarVisible = !collapsed || hovering
  const pendingAuditCount = auditEntries.filter(entry => entry.kind === "blocked" && !entry.reviewedAt).length
  const onSafeActivities = (activities: string[]) => recordSafeActivities(activities, VIEW_LABELS[view])

  return (
    <div dir="rtl" data-dashboard-design={dashboardDesign} className="app-shell flex h-[100dvh] max-h-[100dvh] overflow-hidden bg-background">
      {centralStorageError && (
        <div role="alert" className="fixed bottom-4 left-4 z-[100] flex max-w-xl items-center gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 shadow-xl">
          <span>{centralStorageError} لم يتم اعتماد الحفظ؛ أعد المحاولة بعد إصلاح الاتصال.</span>
          <button type="button" onClick={() => setCentralStorageError("")} className="shrink-0 rounded-lg border border-red-200 px-2 py-1 text-xs font-semibold hover:bg-red-100">إغلاق</button>
        </div>
      )}
      {collapsed && (
        <>
          <div className="fixed inset-y-0 right-0 z-30 w-4" onMouseEnter={() => setHovering(true)} />
          {!hovering && (
            <button
              type="button"
              onClick={() => setHovering(true)}
              aria-label="إظهار القائمة"
              title="إظهار القائمة"
              className="fixed right-0 top-1/2 z-30 -translate-y-1/2 rounded-l-lg border border-sidebar-border bg-sidebar px-1 py-3 text-sidebar-foreground shadow-md transition-opacity hover:opacity-100"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
        </>
      )}
      <div
        onMouseEnter={() => collapsed && setHovering(true)}
        onMouseLeave={() => collapsed && setHovering(false)}
        className={collapsed
          ? `fixed inset-y-0 right-0 z-40 transition-transform duration-200 ${sidebarVisible ? "translate-x-0" : "translate-x-full"}`
          : "relative shrink-0"}
      >
        <AppSidebar
          active={sidebarActiveView}
          onNavigate={navigateFromSidebar}
          username={username}
          isAdmin={isAdmin}
          centralStorage={centralStorageEnabled}
          onLogout={handleLogout}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapsed}
        />
      </div>
      <div className="recon-scope flex-1 overflow-y-auto">
        {view === "home" && <App key={`home-${viewRefreshVersions.home ?? 0}`} initialPage="recon2" homeDesign={dashboardDesign} onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "fuel" && <FuelManagement key={`fuel-${viewRefreshVersions.fuel ?? 0}`} username={username ?? ""} />}
        {view === "payroll" && <EmployeePayroll key={`payroll-${viewRefreshVersions.payroll ?? 0}`} username={username ?? ""} />}
        {view === "attendance" && centralStorageEnabled && <AttendanceManagement key={`attendance-${viewRefreshVersions.attendance ?? 0}`} username={username ?? ""} onNavigateToPayroll={() => setView("payroll")} />}
        {view === "transfers" && <TransfersManagement key={`transfers-${viewRefreshVersions.transfers ?? 0}`} username={username ?? ""} />}
        {view === "cashbox" && <CashboxFinance key={`cashbox-${viewRefreshVersions.cashbox ?? 0}`} username={username ?? ""} />}
        {view === "cashVouchers" && <CashVouchers key={`cashVouchers-${viewRefreshVersions.cashVouchers ?? 0}`} username={username ?? ""} />}
        {view === "salesInvoice" && <SalesInvoice key={`salesInvoice-${viewRefreshVersions.salesInvoice ?? 0}`} username={username ?? ""} />}
        {view === "visaReconciliation" && <VisaReconciliation key={`visaReconciliation-${viewRefreshVersions.visaReconciliation ?? 0}`} username={username ?? ""} onBack={() => setView("home")} />}
        {view === "productTemplate" && <ProductTemplateTool key={`productTemplate-${viewRefreshVersions.productTemplate ?? 0}`} />}
        {view === "baytWholesale" && <ProductTemplateTool key={`baytWholesale-${viewRefreshVersions.baytWholesale ?? 0}`} title="منصة بيت الجملة" />}
        {view === "productComparison" && <ProductComparisonTool key={`productComparison-${viewRefreshVersions.productComparison ?? 0}`} />}
        {view === "customers" && <AccountingManagement key={`customers-${viewRefreshVersions.customers ?? 0}`} username={username ?? ""} section="customers" />}
        {view === "suppliers" && <AccountingManagement
          key={`suppliers-${viewRefreshVersions.suppliers ?? 0}`}
          username={username ?? ""}
          section="suppliers"
          onOpenFuelInvoice={invoiceId => {
            const normalizedUsername = (username ?? "").normalize("NFKC").trim().toLocaleLowerCase("en-US")
            sessionStorage.setItem(`fuel_invoice_to_open:${normalizedUsername}`, invoiceId)
            setView("fuel")
          }}
        />}
        {view === "accounts" && <AccountingManagement key={`accounts-${viewRefreshVersions.accounts ?? 0}`} username={username ?? ""} section="accounts" />}
        <CustomerBalances
          key={`customerBalances-${viewRefreshVersions.customerBalances ?? 0}`}
          onDueRemindersChange={setCustomerReminderCount}
          onBalanceHistoryCountChange={setCustomerBalanceHistoryCount}
          openHistoryRequest={balanceHistoryRequest}
          remindersEnabled={!safetyLocked}
          visible={view === "customerBalances"}
          username={username ?? ""}
          missingCustomerPolicy={customerMissingPolicy}
          missingCustomerPolicyReady={customerPolicyReady}
        />
        <CustomerNotes
          key={`customerNotes-${viewRefreshVersions.customerNotes ?? 0}`}
          username={username ?? ""}
          visible={view === "customerNotes"}
          onDueRemindersChange={setMemoReminderCount}
        />
        {view === "documentStudio" && <DocumentStudio key={`documentStudio-${viewRefreshVersions.documentStudio ?? 0}`} />}
        {view === "files" && centralStorageEnabled && <UserFilesView key={`files-${viewRefreshVersions.files ?? 0}`} />}
        {view === "ingestion" && centralStorageEnabled && <DataIngestionHub key={`ingestion-${viewRefreshVersions.ingestion ?? 0}`} />}
        {view === "weeklyReport" && centralStorageEnabled && <WeeklyReportDashboard key={`weeklyReport-${viewRefreshVersions.weeklyReport ?? 0}`} />}
        {view === "adminUsers" && isAdmin && centralStorageEnabled && <AdminUsersView key={`adminUsers-${viewRefreshVersions.adminUsers ?? 0}`} />}
        {view === "recon" && <App key={`recon-${viewRefreshVersions.recon ?? 0}`} initialPage="recon2" homeDesign={dashboardDesign} onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "assistant" && <App key={`assistant-${viewRefreshVersions.assistant ?? 0}`} initialPage="assist" onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "manual" && <App key={`manual-${viewRefreshVersions.manual ?? 0}`} initialPage="manual" onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "report" && <App key={`report-${viewRefreshVersions.report ?? 0}`} initialPage="report" username={username ?? ""} onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "splitTool" && <App key={`splitTool-${viewRefreshVersions.splitTool ?? 0}`} initialPage="splitTool" onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "batchCutoff" && <App key={`batchCutoff-${viewRefreshVersions.batchCutoff ?? 0}`} initialPage="batchCutoff" onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "clearing" && <App key={`clearing-${viewRefreshVersions.clearing ?? 0}`} initialPage="clearing" onSafeActivities={onSafeActivities} onNavigateToAppSection={setView} onActivePageChange={setSidebarActiveView} />}
        {view === "processor" && <AccountStatementProcessor key={`processor-${viewRefreshVersions.processor ?? 0}`} />}
        {view === "guide" && <UserGuideView key={`guide-${viewRefreshVersions.guide ?? 0}`} onNavigate={setView} />}
        {view === "profile" && <ProfileView key={`profile-${viewRefreshVersions.profile ?? 0}`} username={username} onUsernameChange={setUsername} />}
        {view === "settings" && <SettingsView
          key={`settings-${viewRefreshVersions.settings ?? 0}`}
          safetyLocked={safetyLocked}
          centralStorage={centralStorageEnabled}
          auditEntries={auditEntries}
          onActivateSafetyLock={activateSafetyLock}
          onMarkAuditReviewed={markAuditReviewed}
          onChangeLoginPassword={changeLoginPassword}
          customerMissingPolicy={customerMissingPolicy}
          customerPolicyReady={customerPolicyReady}
          customerPolicyError={customerPolicyError}
          onCustomerMissingPolicyChange={policy => void changeCustomerMissingPolicy(policy)}
          dashboardDesign={dashboardDesign}
          onDashboardDesignChange={changeDashboardDesign}
          username={username}
        />}
      </div>
      {pendingAuditCount > 0 && !safetyLocked && (
        <button
          type="button"
          onClick={() => setView("settings")}
          className="fixed left-4 top-4 z-50 flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 shadow-lg hover:bg-red-100"
        >
          <span className="h-2 w-2 rounded-full bg-red-600" />
          {pendingAuditCount} محاولة غير آمنة بانتظار المراجعة
        </button>
      )}
      {customerBalanceHistoryCount > 0 && !safetyLocked && (
        <button
          type="button"
          onClick={() => {
            setView("customerBalances")
            setBalanceHistoryRequest(current => current + 1)
          }}
          aria-label="فتح سجل فروقات أرصدة الزبائن"
          title="سجل فروقات أرصدة الزبائن"
          className={`group fixed left-4 ${pendingAuditCount > 0 ? "top-16" : "top-4"} z-50 flex h-11 w-11 items-center justify-center rounded-full border border-cyan-300 bg-cyan-50 text-cyan-900 shadow-lg transition-[width,border-radius,background-color] duration-300 hover:w-60 hover:justify-start hover:rounded-lg hover:bg-cyan-100 focus-visible:w-60 focus-visible:justify-start focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500`}
        >
          <span className="relative flex h-11 w-11 shrink-0 items-center justify-center">
            <History className="h-5 w-5" />
            <span className="absolute -left-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-700 px-0.5 text-[9px] font-bold leading-none text-white">
              {customerBalanceHistoryCount.toLocaleString("ar")}
            </span>
          </span>
          <span className="max-w-0 overflow-hidden text-xs font-semibold opacity-0 transition-[max-width,opacity] duration-300 group-hover:mr-1 group-hover:max-w-[190px] group-hover:opacity-100 group-focus-visible:mr-1 group-focus-visible:max-w-[190px] group-focus-visible:opacity-100">
            سجل فروقات أرصدة الزبائن
          </span>
        </button>
      )}
      {customerReminderCount > 0 && view !== "customerBalances" && !safetyLocked && (
        <button
          type="button"
          onClick={() => setView("customerBalances")}
          aria-label={`${customerReminderCount.toLocaleString("ar")} تذكير مستحق لأرصدة الزبائن`}
          title={`${customerReminderCount.toLocaleString("ar")} تذكير مستحق لأرصدة الزبائن`}
          style={{ top: `${16 + (pendingAuditCount > 0 ? 48 : 0) + (customerBalanceHistoryCount > 0 ? 48 : 0)}px` }}
          className="group fixed left-4 z-50 flex h-11 w-11 items-center justify-center whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 text-amber-900 shadow-lg transition-[width,border-radius,background-color] duration-300 ease-out hover:w-80 hover:justify-start hover:rounded-lg hover:bg-amber-100 focus-visible:w-80 focus-visible:justify-start focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
        >
          <span className="relative flex h-11 w-11 shrink-0 items-center justify-center">
            <BellRing className="h-5 w-5" />
            <span className="absolute -left-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-700 px-0.5 text-[9px] font-bold leading-none text-white">
              {customerReminderCount.toLocaleString("ar")}
            </span>
          </span>
          <span className="max-w-0 overflow-hidden text-xs font-semibold opacity-0 transition-[max-width,opacity] duration-300 group-hover:mr-1 group-hover:max-w-[280px] group-hover:opacity-100 group-focus-visible:mr-1 group-focus-visible:max-w-[280px] group-focus-visible:opacity-100">
            {customerReminderCount.toLocaleString("ar")} تذكير مستحق لأرصدة الزبائن
          </span>
        </button>
      )}
      {memoReminderCount > 0 && view !== "customerNotes" && !safetyLocked && (
        <button
          type="button"
          onClick={() => setView("customerNotes")}
          aria-label={`${memoReminderCount.toLocaleString("ar")} تذكير مستحق في الملاحظات`}
          title={`${memoReminderCount.toLocaleString("ar")} تذكير مستحق في الملاحظات`}
          style={{ top: `${16 + (pendingAuditCount > 0 ? 48 : 0) + (customerBalanceHistoryCount > 0 ? 48 : 0) + (customerReminderCount > 0 && view !== "customerBalances" && !safetyLocked ? 48 : 0)}px` }}
          className="group fixed left-4 z-50 flex h-11 w-11 items-center justify-center whitespace-nowrap rounded-full border border-cyan-300 bg-cyan-50 text-cyan-900 shadow-lg transition-[width,border-radius,background-color] duration-300 ease-out hover:w-80 hover:justify-start hover:rounded-lg hover:bg-cyan-100 focus-visible:w-80 focus-visible:justify-start focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
        >
          <span className="relative flex h-11 w-11 shrink-0 items-center justify-center">
            <BellRing className="h-5 w-5" />
            <span className="absolute -left-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-700 px-0.5 text-[9px] font-bold leading-none text-white">
              {memoReminderCount.toLocaleString("ar")}
            </span>
          </span>
          <span className="max-w-0 overflow-hidden text-xs font-semibold opacity-0 transition-[max-width,opacity] duration-300 group-hover:mr-1 group-hover:max-w-[280px] group-hover:opacity-100 group-focus-visible:mr-1 group-focus-visible:max-w-[280px] group-focus-visible:opacity-100">
            {memoReminderCount.toLocaleString("ar")} تذكير مستحق في الملاحظات
          </span>
        </button>
      )}
      {safetyLocked && <SafetyLockOverlay activeScreen={VIEW_LABELS[view]} onAttempt={recordBlockedAction} onUnlock={unlockSafety} />}
      <FloatingCalculator open={calculatorOpen} onClose={() => setCalculatorOpen(false)} />
    </div>
  )
}
