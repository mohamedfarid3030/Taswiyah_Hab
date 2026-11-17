"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { Bell, Check, Clock3, Plus, Trash2, X } from "lucide-react"
import { centralStorageEnabled, centralStorageGet, centralStorageSet } from "../lib/central-storage"
import { useGlobalLoading } from "./global-loading"

type CustomerMemo = {
  id: string
  text: string
  createdAt: string
  reminderAt?: string
  tasks?: CustomerTask[]
  completedAt?: string
}

type CustomerTask = {
  id: string
  text: string
  reminderAt: string
  completedAt?: string
}

type TaskDraft = { id: string; text: string; reminderAt: string }

function tasksForMemo(memo: CustomerMemo): CustomerTask[] {
  if (memo.tasks?.length) return memo.tasks
  return [{ id: memo.id, text: memo.text, reminderAt: memo.reminderAt ?? "", completedAt: memo.completedAt }]
}

function isMemoComplete(memo: CustomerMemo): boolean {
  return tasksForMemo(memo).every(task => !!task.completedAt)
}

function createId(): string {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function toDateTimeLocal(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function initialReminderTime(): string {
  return toDateTimeLocal(new Date(Date.now() + 60 * 60_000))
}

export function CustomerNotes({
  username,
  visible = true,
  onDueRemindersChange,
}: {
  username: string
  visible?: boolean
  onDueRemindersChange?: (count: number) => void
}) {
  const normalizedUsername = username.normalize("NFKC").trim().toLocaleLowerCase("en-US")
  const storageKey = `customer_memos:${normalizedUsername}`
  const [memos, setMemos] = useState<CustomerMemo[]>([])
  const [memoText, setMemoText] = useState("")
  const [taskDrafts, setTaskDrafts] = useState<TaskDraft[]>([{ id: createId(), text: "", reminderAt: initialReminderTime() }])
  const [reminderMode, setReminderMode] = useState<"shared" | "individual">("individual")
  const [sharedReminderAt, setSharedReminderAt] = useState(initialReminderTime)
  const [readyKey, setReadyKey] = useState<string | null>(null)
  const [hasChanges, setHasChanges] = useState(false)
  const [filter, setFilter] = useState<"open" | "all" | "completed">("open")
  const [error, setError] = useState("")
  const [now, setNow] = useState(() => new Date())

  useGlobalLoading(visible && readyKey !== storageKey && !error, "جاري تحميل الملاحظات...")

  useEffect(() => {
    let active = true
    setReadyKey(null)
    setMemos([])
    setHasChanges(false)
    const load = async () => {
      try {
        const stored = centralStorageEnabled
          ? await centralStorageGet<CustomerMemo[]>(storageKey) ?? []
          : JSON.parse(localStorage.getItem(storageKey) ?? "[]") as CustomerMemo[]
        if (!Array.isArray(stored)) throw new Error("قائمة الملاحظات المحفوظة غير صالحة.")
        if (active) {
          setMemos(stored)
          setReadyKey(storageKey)
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? `تعذر تحميل الملاحظات: ${cause.message}` : "تعذر تحميل الملاحظات.")
      }
    }
    void load()
    return () => { active = false }
  }, [storageKey])

  useEffect(() => {
    if (readyKey !== storageKey || !hasChanges) return
    let active = true
    const timer = window.setTimeout(() => {
      const save = async () => {
        try {
          if (centralStorageEnabled) {
            await centralStorageSet(storageKey, memos)
          } else {
            localStorage.setItem(storageKey, JSON.stringify(memos))
          }
          if (active) {
            setHasChanges(false)
            setError("")
          }
        } catch (cause) {
          if (active) setError(cause instanceof Error ? `تعذر حفظ الملاحظات: ${cause.message}` : "تعذر حفظ الملاحظات.")
        }
      }
      void save()
    }, 250)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [hasChanges, memos, readyKey, storageKey])

  useEffect(() => {
    const refresh = () => setNow(new Date())
    const timer = window.setInterval(refresh, 30_000)
    window.addEventListener("focus", refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("focus", refresh)
    }
  }, [])

  const visibleMemos = useMemo(() => memos.filter(memo =>
    filter === "all" || (filter === "completed" ? isMemoComplete(memo) : !isMemoComplete(memo)),
  ), [filter, memos])
  const dueTasks = useMemo(() => memos.flatMap(memo => tasksForMemo(memo)
    .filter(task => !task.completedAt && !!task.reminderAt && new Date(task.reminderAt).getTime() <= now.getTime())
    .map(task => ({ memo, task }))), [memos, now])

  useEffect(() => {
    onDueRemindersChange?.(dueTasks.length)
  }, [dueTasks.length, onDueRemindersChange])

  const addMemo = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const tasks = taskDrafts.map(task => ({ ...task, text: task.text.trim() })).filter(task => task.text)
    if (!tasks.length) {
      setError("أضف مهمة واحدة على الأقل داخل الملاحظة.")
      return
    }
    const invalidReminder = reminderMode === "shared"
      ? !sharedReminderAt || !Number.isFinite(new Date(sharedReminderAt).getTime())
      : tasks.some(task => !task.reminderAt || !Number.isFinite(new Date(task.reminderAt).getTime()))
    if (invalidReminder) {
      setError("حدد وقت تذكير صالحاً لكل مهمة أو استخدم وقتاً موحداً.")
      return
    }
    const savedTasks = tasks.map(task => ({
      id: createId(),
      text: task.text,
      reminderAt: reminderMode === "shared" ? sharedReminderAt : task.reminderAt,
    }))
    setMemos(current => [{
      id: createId(),
      text: memoText.trim(),
      createdAt: new Date().toISOString(),
      tasks: savedTasks,
    }, ...current])
    setHasChanges(true)
    setMemoText("")
    setTaskDrafts([{ id: createId(), text: "", reminderAt: initialReminderTime() }])
    setSharedReminderAt(initialReminderTime())
    setError("")
  }

  const addTask = () => setTaskDrafts(current => [...current, { id: createId(), text: "", reminderAt: initialReminderTime() }])

  const completeTask = (memoId: string, taskId: string) => {
    setMemos(current => current.map(memo => {
      if (memo.id !== memoId) return memo
      const completedAt = new Date().toISOString()
      const tasks = tasksForMemo(memo).map(task => task.id === taskId ? { ...task, completedAt } : task)
      return {
        ...memo,
        text: memo.tasks?.length ? memo.text : "",
        tasks,
        completedAt: tasks.every(task => !!task.completedAt) ? completedAt : undefined,
      }
    }))
    setHasChanges(true)
  }

  const deleteMemo = (memoId: string) => {
    setMemos(current => current.filter(memo => memo.id !== memoId))
    setHasChanges(true)
  }

  if (!visible) return null

  return (
    <main dir="rtl" className="min-h-full bg-[#f4f7fb] px-4 py-7 text-slate-900 sm:px-7 lg:px-10">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="rounded-3xl bg-[#10243c] px-6 py-8 text-white shadow-xl sm:px-9">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-cyan-100"><Bell className="h-3.5 w-3.5" />ملاحظات وتذكيرات شخصية</div>
          <h1 className="mt-3 text-2xl font-extrabold sm:text-3xl">منصة الملاحظات</h1>
          <p className="mt-2 text-sm leading-6 text-slate-300">سجل ما تريد متابعته وحدد وقت التذكير. تبقى ملاحظاتك محفوظة لحسابك حتى مع تحديث أو حذف كشف الأرصدة.</p>
          <p className="mt-3 text-xs text-cyan-100">الوقت الحالي: {now.toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" })}</p>
        </header>

        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}

        <form onSubmit={addMemo} className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <label className="block space-y-1.5 text-sm font-semibold"><span>عنوان أو تفاصيل الملاحظة (اختياري)</span><textarea rows={2} value={memoText} onChange={event => setMemoText(event.target.value)} placeholder="مثال: متابعة حساب الزبون أحمد..." className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100" /></label>
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold">المهام داخل الملاحظة</h2>
              <button type="button" onClick={addTask} className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-white px-3 py-2 text-xs font-semibold text-cyan-800 hover:bg-cyan-50"><Plus className="h-4 w-4" />إضافة مهمة</button>
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="inline-flex items-center gap-2"><input type="radio" name="reminder-mode" checked={reminderMode === "individual"} onChange={() => setReminderMode("individual")} />تذكير مستقل لكل مهمة</label>
              <label className="inline-flex items-center gap-2"><input type="radio" name="reminder-mode" checked={reminderMode === "shared"} onChange={() => setReminderMode("shared")} />تذكير موحد لكل المهام</label>
            </div>
            {reminderMode === "shared" && <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[230px] flex-1 space-y-1.5 text-xs font-semibold text-slate-700"><span>موعد التذكير الموحد</span><input type="datetime-local" required value={sharedReminderAt} onChange={event => setSharedReminderAt(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal" /></label>
              <button type="button" onClick={() => setSharedReminderAt(initialReminderTime())} className="inline-flex items-center gap-2 rounded-xl border border-cyan-200 bg-white px-3 py-2.5 text-xs font-semibold text-cyan-800 hover:bg-cyan-50"><Clock3 className="h-4 w-4" />بعد ساعة</button>
            </div>}
            <div className="space-y-3">
              {taskDrafts.map((task, index) => <div key={task.id} className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <label className="space-y-1 text-xs font-semibold"><span>المهمة {index + 1}</span><input required value={task.text} onChange={event => setTaskDrafts(current => current.map(item => item.id === task.id ? { ...item, text: event.target.value } : item))} placeholder="اكتب المهمة المطلوبة..." className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal" /></label>
                <div className="flex items-end gap-2">
                  {reminderMode === "individual" && <label className="min-w-[210px] flex-1 space-y-1 text-xs font-semibold"><span>موعد التذكير</span><input type="datetime-local" required value={task.reminderAt} onChange={event => setTaskDrafts(current => current.map(item => item.id === task.id ? { ...item, reminderAt: event.target.value } : item))} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal" /></label>}
                  <button type="button" disabled={taskDrafts.length === 1} onClick={() => setTaskDrafts(current => current.filter(item => item.id !== task.id))} aria-label={`حذف المهمة ${index + 1}`} className="rounded-lg border border-rose-200 p-2 text-rose-700 hover:bg-rose-50 disabled:opacity-40"><X className="h-4 w-4" /></button>
                </div>
              </div>)}
            </div>
          </section>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] leading-5 text-slate-500">تظهر التذكيرات داخل المنصة ما دامت مفتوحة. لا يمكن تشغيل تذكير ويب بعد إغلاق المنصة بالكامل.</p>
            <button type="submit" disabled={readyKey !== storageKey} className="inline-flex items-center gap-2 rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-900 disabled:opacity-50"><Plus className="h-4 w-4" />حفظ الملاحظة والمهام</button>
          </div>
        </form>

        {dueTasks.length > 0 && <section role="alert" className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <h2 className="flex items-center gap-2 text-sm font-bold"><Bell className="h-4 w-4" />لديك {dueTasks.length.toLocaleString("ar")} تذكير مستحق</h2>
          {dueTasks.map(({ memo, task }) => <p key={`${memo.id}:${task.id}`} className="rounded-lg bg-white/80 p-3 text-sm"><strong>{task.text}</strong>{memo.text && <span className="mt-1 block text-xs text-slate-600">{memo.text}</span>}</p>)}
        </section>}

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
            <h2 className="font-bold">سجل الملاحظات ({visibleMemos.length.toLocaleString("ar")})</h2>
            <select value={filter} onChange={event => setFilter(event.target.value as typeof filter)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"><option value="open">غير المكتملة</option><option value="all">الكل</option><option value="completed">المكتملة</option></select>
          </div>
          {!visibleMemos.length && <p className="p-10 text-center text-sm text-slate-500">{readyKey === storageKey ? "لا توجد ملاحظات في هذا العرض." : "جارٍ تحميل ملاحظاتك..."}</p>}
          <ul className="divide-y divide-slate-100">{visibleMemos.map(memo => {
            const tasks = tasksForMemo(memo)
            const legacyMemo = !memo.tasks?.length
            return <li key={memo.id} className={`flex flex-wrap items-start justify-between gap-3 p-4 ${isMemoComplete(memo) ? "bg-slate-50" : ""}`}>
              <div className="min-w-0 flex-1">
                {memo.text && !legacyMemo && <p className="whitespace-pre-wrap text-sm font-semibold leading-6 text-slate-800">{memo.text}</p>}
                <ul className="mt-2 space-y-2">{tasks.map(task => <li key={task.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-100 bg-white p-3">
                  <div className="min-w-0 flex-1">
                    <p className={`whitespace-pre-wrap text-sm leading-6 ${task.completedAt ? "text-slate-500 line-through" : "text-slate-800"}`}>{task.text}</p>
                    <p className="mt-1 text-[11px] text-slate-500">{task.reminderAt ? `التذكير: ${new Date(task.reminderAt).toLocaleString("ar")}` : "بدون تذكير"}{task.completedAt ? ` · اكتملت: ${new Date(task.completedAt).toLocaleString("ar")}` : ""}</p>
                  </div>
                  {!task.completedAt && <button type="button" onClick={() => completeTask(memo.id, task.id)} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"><Check className="h-3.5 w-3.5" />تمت المهمة</button>}
                </li>)}</ul>
                <p className="mt-2 text-[11px] text-slate-500">أُنشئت: {new Date(memo.createdAt).toLocaleString("ar")}</p>
              </div>
              <button type="button" onClick={() => deleteMemo(memo.id)} aria-label="حذف الملاحظة" className="shrink-0 rounded-lg border border-rose-200 p-2 text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
            </li>
          })}</ul>
        </section>
      </div>
    </main>
  )
}
