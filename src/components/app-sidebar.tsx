"use client"

import { User, Settings, Scale, LogOut, ChevronLeft, ChevronDown, Sparkles, Link2, BarChart3, FileSpreadsheet, Split, CalendarRange, ListChecks, Home, BookOpen, ScanText, FolderOpen, UserCog, WalletCards, StickyNote, Upload, ChartNoAxesCombined, Fuel, Banknote, ArrowLeftRight, ReceiptText, CalendarCheck, Users, Truck, BookOpenCheck, Archive, BriefcaseBusiness, ClipboardList, Landmark, Wrench, CreditCard, Package } from "lucide-react"
import { useEffect, useState, type MouseEvent } from "react"

export type ViewId = "home" | "fuel" | "payroll" | "attendance" | "transfers" | "cashbox" | "cashVouchers" | "salesInvoice" | "visaReconciliation" | "productTemplate" | "baytWholesale" | "productComparison" | "customers" | "suppliers" | "accounts" | "customerBalances" | "customerNotes" | "documentStudio" | "recon" | "assistant" | "manual" | "report" | "weeklyReport" | "splitTool" | "batchCutoff" | "clearing" | "processor" | "guide" | "files" | "ingestion" | "adminUsers" | "profile" | "settings"

export function AppSidebar({
  active,
  onNavigate,
  username,
  isAdmin,
  centralStorage,
  onLogout,
  collapsed,
  onToggleCollapse,
}: {
  active: ViewId
  onNavigate: (view: ViewId) => void
  username: string
  isAdmin: boolean
  centralStorage: boolean
  onLogout: () => void
  collapsed: boolean
  onToggleCollapse: () => void
}) {
  type NavItem = { id: ViewId; label: string; icon: typeof User }
  const sections: Array<{ id: string; title: string; icon: typeof User; items: NavItem[] }> = [
    { id: "customers", title: "الزبائن", icon: Users, items: [
      { id: "customers", label: "دليل الزبائن", icon: Users },
      { id: "customerBalances", label: "أرصدة الزبائن", icon: WalletCards },
    ] },
    { id: "accounts", title: "الحسابات", icon: Landmark, items: [
      { id: "cashbox", label: "الصندوق المالي", icon: WalletCards },
      { id: "cashVouchers", label: "سندات القبض والصرف", icon: ReceiptText },
      { id: "accounts", label: "دليل الحسابات", icon: BookOpenCheck },
      { id: "suppliers", label: "دليل الموردين", icon: Truck },
      ...(centralStorage ? [{ id: "weeklyReport" as const, label: "التقرير الشامل", icon: ChartNoAxesCombined }] : []),
    ] },
    ...(centralStorage ? [{ id: "archive", title: "الأرشفة", icon: Archive, items: [
      { id: "files" as const, label: "ملفاتي — أرشيف الملفات والصور", icon: FolderOpen },
      { id: "ingestion" as const, label: "مركز رفع البيانات", icon: Upload },
    ] }] : []),
    { id: "operations", title: "المحروقات والموظفون", icon: BriefcaseBusiness, items: [
      { id: "fuel", label: "منصة المحروقات", icon: Fuel },
      { id: "payroll", label: "كشف الرواتب", icon: Banknote },
      ...(centralStorage ? [{ id: "attendance" as const, label: "الحضور والانصراف", icon: CalendarCheck }] : []),
    ] },
    { id: "sales", title: "الحوالات والفواتير", icon: ReceiptText, items: [
      { id: "transfers", label: "منصة الحوالات", icon: ArrowLeftRight },
      { id: "salesInvoice", label: "منصة الفواتير", icon: ReceiptText },
    ] },
    { id: "products", title: "المنتجات", icon: Package, items: [
      { id: "productTemplate", label: "تجهيز ملف المنتجات", icon: FileSpreadsheet },
      { id: "baytWholesale", label: "منصة بيت الجملة", icon: FileSpreadsheet },
      { id: "productComparison", label: "مقارنة المنتجات", icon: ArrowLeftRight },
    ] },
    { id: "reconciliation", title: "أدوات تسوية هب", icon: Scale, items: [
      { id: "recon", label: "مراحل التسوية", icon: Scale },
      { id: "batchCutoff", label: "أداة تجميع فترة التعطل", icon: CalendarRange },
      { id: "clearing", label: "شاشة تسكير السندات", icon: ListChecks },
      { id: "report", label: "تقرير الفروقات", icon: BarChart3 },
      { id: "manual", label: "المطابقة اليدوية", icon: Link2 },
      { id: "assistant", label: "مساعد المطابقة", icon: Sparkles },
      { id: "visaReconciliation", label: "مطابقة الفيزا", icon: CreditCard },
      { id: "splitTool", label: "تسوية حوالات وفواتير متعددة", icon: Split },
    ] },
    { id: "other", title: "أدوات مساندة", icon: Wrench, items: [
      { id: "processor", label: "معالج كشوفات الحسابات", icon: FileSpreadsheet },
      { id: "documentStudio", label: "المستندات الذكية", icon: ScanText },
      { id: "customerNotes", label: "ملاحظات وتذكيرات", icon: StickyNote },
    ] },
  ]
  const activeSection = sections.find(section => section.items.some(item => item.id === active))?.id ?? "customers"
  const [expandedSection, setExpandedSection] = useState(activeSection)
  useEffect(() => setExpandedSection(activeSection), [activeSection])
  const viewHref = (view: ViewId) => {
    const url = new URL(window.location.href)
    url.searchParams.set("view", view)
    return `${url.pathname}${url.search}${url.hash}`
  }
  const handleNavigationClick = (event: MouseEvent<HTMLAnchorElement>, view: ViewId) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onNavigate(view)
  }

  return (
    <aside
      className={`flex h-screen w-60 shrink-0 flex-col border-l border-sidebar-border bg-sidebar text-sidebar-foreground ${
        collapsed ? "shadow-2xl" : ""
      }`}
    >
      <button
        type="button"
        onClick={onToggleCollapse}
        title="اضغط لإخفاء القائمة"
        className="flex items-center gap-2.5 border-b border-sidebar-border px-4 py-4 text-right transition-colors hover:bg-sidebar-accent"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground overflow-hidden">
          <img src="/taswiyah-logo.png" alt="Taswiyah Hub" className="h-full w-full object-cover mix-blend-multiply" />
        </div>
        <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold">Taswiyah Hub</div>
            <div className="truncate text-[10px] text-sidebar-foreground/60">محطتك الأولى لتسوية الحسابات بدقة.</div>
        </div>
        <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>

      <nav className="flex-1 space-y-1 overflow-y-auto p-3">
        <a href={viewHref("home")} onClick={event => handleNavigationClick(event, "home")} aria-current={active === "home" ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${active === "home" ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-primary"}`}>
          <Home className="h-4 w-4 shrink-0" /><span>الصفحة الرئيسية</span>
        </a>
        {sections.map(section => {
          const SectionIcon = section.icon
          const expanded = expandedSection === section.id
          return <section key={section.id} className="pt-1">
            <div className={`flex w-full items-center gap-2 rounded-lg text-sm font-bold transition-colors ${section.id === activeSection ? "text-sidebar-primary" : "text-sidebar-foreground hover:bg-sidebar-accent"}`}>
              <a href={viewHref(section.items[0].id)} onClick={event => handleNavigationClick(event, section.items[0].id)} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2.5">
                <SectionIcon className="h-4 w-4 shrink-0" /><span className="flex-1 text-right">{section.title}</span>
              </a>
              <button type="button" aria-label={`${expanded ? "طي" : "توسيع"} قسم ${section.title}`} aria-expanded={expanded}
                onClick={() => setExpandedSection(current => current === section.id ? "" : section.id)}
                className="rounded-lg px-2 py-2.5 hover:bg-sidebar-accent">
                <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
              </button>
            </div>
            {expanded && <div className="mr-3 space-y-0.5 border-r border-sidebar-border pr-2">
              {section.items.map(item => {
                const Icon = item.icon
                const isActive = active === item.id
                return <a key={item.id} href={viewHref(item.id)} onClick={event => handleNavigationClick(event, item.id)} aria-current={isActive ? "page" : undefined}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-right text-xs font-medium transition-colors ${isActive ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-primary"}`}>
                  <Icon className="h-4 w-4 shrink-0" /><span>{item.label}</span>
                </a>
              })}
            </div>}
          </section>
        })}
        <div className="my-2 border-t border-sidebar-border" />
        {centralStorage && isAdmin && <a href={viewHref("adminUsers")} onClick={event => handleNavigationClick(event, "adminUsers")} aria-current={active === "adminUsers" ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${active === "adminUsers" ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent"}`}><UserCog className="h-4 w-4" /><span>إدارة المستخدمين</span></a>}
        <a href={viewHref("guide")} onClick={event => handleNavigationClick(event, "guide")} aria-current={active === "guide" ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${active === "guide" ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent"}`}><BookOpen className="h-4 w-4" /><span>دليل المستخدم</span></a>
        <a href={viewHref("profile")} onClick={event => handleNavigationClick(event, "profile")} aria-current={active === "profile" ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${active === "profile" ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent"}`}><User className="h-4 w-4" /><span>الملف الشخصي</span></a>
        <a href={viewHref("settings")} onClick={event => handleNavigationClick(event, "settings")} aria-current={active === "settings" ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${active === "settings" ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent"}`}><Settings className="h-4 w-4" /><span>الإعدادات</span></a>
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <div className="mb-2 flex items-center gap-3 rounded-lg px-3 py-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-sidebar-accent text-sidebar-accent-foreground">
            <User className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{username}</div>
            <div className="text-xs text-muted-foreground">مستخدم مسجّل</div>
          </div>
        </div>
        <button
          onClick={onLogout}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </aside>
  )
}
