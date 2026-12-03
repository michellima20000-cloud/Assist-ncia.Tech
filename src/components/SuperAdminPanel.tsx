import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Crown,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Ban,
  Calendar,
  DollarSign,
  Users,
  Store,
  Trash2,
  ChevronDown,
  ChevronUp,
  Infinity as InfinityIcon,
  Sparkles,
  FileText,
  UserCheck,
  AlertTriangle,
  Bell,
  Calculator,
  Pencil
} from "lucide-react";
import {
  getTodayBrazilDateStr,
  extractCalendarDateStr,
  addDaysToDateStr,
  diffCalendarDays,
  formatDateStrBR,
  parseCurrencyInput
} from "../lib/dateUtils";

interface SuperAdminEmployee {
  id: string;
  name: string;
  email: string;
  role: string;
  status?: string;
}

interface SuperAdminPaymentEntry {
  date: string;
  dateStr?: string;
  amount: number;
  days?: number | null;
  expiresDate?: string | null;
  notes?: string;
  recordedBy?: string;
}

interface SuperAdminAccount {
  userId: string;
  companyId: string;
  companyName: string;
  ownerName: string;
  ownerEmail: string;
  phone?: string;
  isMasterStore: boolean;
  status: "ativo" | "pendente" | "bloqueado";
  expiresAt: string | null;
  expiresDate?: string | null;
  isExpired: boolean;
  daysRemaining: number | null;
  daysPaid?: number | null;
  lastPaymentDate?: string | null;
  lastPaymentDateStr?: string | null;
  lastPaymentAmount?: number | null;
  totalPaid?: number;
  paymentHistory?: SuperAdminPaymentEntry[];
  paymentNotes?: string;
  activatedAt?: string | null;
  createdAt?: string | null;
  employees: SuperAdminEmployee[];
  employeesCount: number;
  ordersCount: number;
  clientsCount: number;
}

interface SuperAdminPanelProps {
  onBack: () => void;
}

export default function SuperAdminPanel({ onBack }: SuperAdminPanelProps) {
  const [accounts, setAccounts] = useState<SuperAdminAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "pendente" | "ativo" | "expiring_soon" | "expired_blocked">("all");
  const [expandedStoreId, setExpandedStoreId] = useState<string | null>(null);

  // Activation / Time Modal state
  const [selectedAccount, setSelectedAccount] = useState<SuperAdminAccount | null>(null);
  const [timeMode, setTimeMode] = useState<"days" | "renew" | "date" | "lifetime">("days");
  const [paymentDateInput, setPaymentDateInput] = useState<string>(() => getTodayBrazilDateStr());
  const [daysInput, setDaysInput] = useState<string>("30");
  const [customDateInput, setCustomDateInput] = useState<string>("");
  const [monthlyPlanCalcInput, setMonthlyPlanCalcInput] = useState<string>("");
  const [paymentAmountInput, setPaymentAmountInput] = useState<string>("");
  const [paymentNotesInput, setPaymentNotesInput] = useState<string>("");
  const [recordPaymentFlag, setRecordPaymentFlag] = useState<boolean>(true);
  const [savingAction, setSavingAction] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { type: "status"; acc: SuperAdminAccount; nextStatus: "ativo" | "bloqueado" | "pendente" }
    | { type: "delete"; acc: SuperAdminAccount }
    | null
  >(null);

  // Edit Payments / Received Values Modal state
  const [editingPaymentAccount, setEditingPaymentAccount] = useState<SuperAdminAccount | null>(null);
  const [editTotalPaidInput, setEditTotalPaidInput] = useState<string>("");
  const [editLastAmountInput, setEditLastAmountInput] = useState<string>("");
  const [editLastDateInput, setEditLastDateInput] = useState<string>("");
  const [editNotesInput, setEditNotesInput] = useState<string>("");
  const [editHistoryItems, setEditHistoryItems] = useState<
    Array<{ dateStr: string; amountStr: string; notes: string; days?: number | null; expiresDate?: string | null; recordedBy?: string }>
  >([]);

  const fetchAccounts = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/super-admin/accounts");
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || "Não foi possível carregar as contas.");
      }
      const data = await res.json();
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
    } catch (err: any) {
      setError(err.message || "Erro ao carregar contas.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAccounts();
  }, []);

  const stats = useMemo(() => {
    const nonMaster = accounts.filter(a => !a.isMasterStore);
    const total = accounts.length;
    const active = nonMaster.filter(a => a.status === "ativo" && !a.isExpired).length + accounts.filter(a => a.isMasterStore).length;
    const pending = nonMaster.filter(a => a.status === "pendente").length;
    const expiringSoon = nonMaster.filter(
      a => a.status === "ativo" && !a.isExpired && a.daysRemaining !== null && a.daysRemaining <= 5
    ).length;
    const blockedOrExpired = nonMaster.filter(a => a.status === "bloqueado" || (a.status === "ativo" && a.isExpired)).length;
    const totalReceived = nonMaster.reduce((sum, a) => {
      const val = Number(a.totalPaid ?? a.lastPaymentAmount ?? 0);
      return sum + (isFinite(val) ? val : 0);
    }, 0);
    return {
      total,
      active,
      pending,
      expiringSoon,
      blockedOrExpired,
      totalReceived: Math.round(totalReceived * 100) / 100
    };
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return accounts.filter(acc => {
      if (statusFilter === "pendente" && acc.status !== "pendente") return false;
      if (statusFilter === "ativo" && !(acc.status === "ativo" && !acc.isExpired)) return false;
      if (
        statusFilter === "expiring_soon" &&
        !(
          !acc.isMasterStore &&
          acc.status === "ativo" &&
          !acc.isExpired &&
          acc.daysRemaining !== null &&
          acc.daysRemaining <= 5
        )
      ) {
        return false;
      }
      if (statusFilter === "expired_blocked" && !(acc.status === "bloqueado" || (acc.status === "ativo" && acc.isExpired))) return false;

      if (!q) return true;
      return (
        acc.companyName.toLowerCase().includes(q) ||
        acc.ownerName.toLowerCase().includes(q) ||
        acc.ownerEmail.toLowerCase().includes(q) ||
        acc.companyId.toLowerCase().includes(q)
      );
    });
  }, [accounts, searchTerm, statusFilter]);

  const openTimeModal = (acc: SuperAdminAccount) => {
    const todayBr = getTodayBrazilDateStr();
    setSelectedAccount(acc);
    const hasActiveFuture = acc.status === "ativo" && !acc.isExpired && (acc.expiresDate || acc.expiresAt);
    setTimeMode("days");
    const basePayDate = acc.lastPaymentDateStr || todayBr;
    setPaymentDateInput(basePayDate);
    const defaultDays = acc.daysPaid && acc.daysPaid > 0 ? String(acc.daysPaid) : "30";
    setDaysInput(defaultDays);
    const existingExpDateStr = extractCalendarDateStr(acc.expiresDate || acc.expiresAt);
    setCustomDateInput(existingExpDateStr || addDaysToDateStr(basePayDate, Number(defaultDays) || 30));
    setMonthlyPlanCalcInput("");
    setPaymentAmountInput(
      !hasActiveFuture && acc.lastPaymentAmount !== null && acc.lastPaymentAmount !== undefined
        ? Number(acc.lastPaymentAmount).toFixed(2).replace(".", ",")
        : ""
    );
    setPaymentNotesInput(acc.paymentNotes || "");
    setRecordPaymentFlag(true);
    setFeedback(null);
  };

  // Live preview of calculated expiration date & values inside modal
  const modalPreview = useMemo(() => {
    const todayBr = getTodayBrazilDateStr();
    const payDate = extractCalendarDateStr(paymentDateInput) || todayBr;
    const numDays = Math.max(1, Math.min(3650, Math.round(Number(daysInput) || 30)));
    let previewExpDate: string | null = null;
    let totalDays = numDays;

    if (timeMode === "lifetime") {
      previewExpDate = null;
      totalDays = 0;
    } else if (timeMode === "date") {
      previewExpDate = extractCalendarDateStr(customDateInput) || todayBr;
      totalDays = Math.max(0, diffCalendarDays(payDate, previewExpDate));
    } else if (timeMode === "renew" && selectedAccount) {
      const curExpStr = extractCalendarDateStr(selectedAccount.expiresDate || selectedAccount.expiresAt);
      const baseDate = curExpStr && diffCalendarDays(todayBr, curExpStr) > 0 ? curExpStr : payDate;
      previewExpDate = addDaysToDateStr(baseDate, numDays);
      totalDays = numDays;
    } else {
      previewExpDate = addDaysToDateStr(payDate, numDays);
      totalDays = numDays;
    }

    const remainingFromToday = previewExpDate ? diffCalendarDays(todayBr, previewExpDate) : null;
    const parsedPaid = parseCurrencyInput(paymentAmountInput);
    const perDayDays = remainingFromToday !== null && remainingFromToday > 0 ? remainingFromToday : totalDays;
    const perDayValue = parsedPaid !== null && perDayDays > 0 ? parsedPaid / perDayDays : null;
    const prevTotal = Number(selectedAccount?.totalPaid ?? selectedAccount?.lastPaymentAmount ?? 0) || 0;
    const projectedTotal =
      parsedPaid !== null && parsedPaid > 0 && recordPaymentFlag
        ? Math.round((prevTotal + parsedPaid) * 100) / 100
        : prevTotal;

    return {
      todayBr,
      payDate,
      previewExpDate,
      totalDays,
      remainingFromToday,
      parsedPaid,
      perDayValue,
      projectedTotal
    };
  }, [paymentDateInput, daysInput, customDateInput, timeMode, paymentAmountInput, recordPaymentFlag, selectedAccount]);

  const applyMonthlyCalculator = (monthlyStr: string, targetDaysStr: string) => {
    const monthly = parseCurrencyInput(monthlyStr);
    const d = Math.max(1, Math.round(Number(targetDaysStr) || 30));
    if (monthly !== null && monthly > 0) {
      const computed = Math.round((monthly / 30) * d * 100) / 100;
      setPaymentAmountInput(computed.toFixed(2).replace(".", ","));
    }
  };

  const handleConfirmActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccount) return;
    setSavingAction(true);
    setFeedback(null);
    try {
      const payload: any = {
        mode: timeMode,
        days: Number(daysInput) || 30,
        expiresAt: customDateInput,
        paymentDate: paymentDateInput,
        paymentAmount: paymentAmountInput,
        paymentNotes: paymentNotesInput,
        recordPayment: recordPaymentFlag
      };
      const res = await fetch(`/api/super-admin/accounts/${selectedAccount.userId}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || data.message || "Falha ao ativar conta.");
      }
      setFeedback({
        type: "success",
        text: data.message || `Conta de ${selectedAccount.ownerName} ativada com sucesso!`
      });
      setSelectedAccount(null);
      await fetchAccounts();
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Erro ao ativar conta." });
    } finally {
      setSavingAction(false);
    }
  };

  const handleToggleStatus = (acc: SuperAdminAccount, nextStatus: "ativo" | "bloqueado" | "pendente") => {
    setConfirmAction({ type: "status", acc, nextStatus });
  };

  const handleDeleteAccount = (acc: SuperAdminAccount) => {
    setConfirmAction({ type: "delete", acc });
  };

  const openEditPaymentsModal = (acc: SuperAdminAccount) => {
    setEditingPaymentAccount(acc);
    const totalVal = Number(acc.totalPaid ?? acc.lastPaymentAmount ?? 0) || 0;
    setEditTotalPaidInput(totalVal.toFixed(2).replace(".", ","));
    setEditLastAmountInput(
      acc.lastPaymentAmount !== null && acc.lastPaymentAmount !== undefined
        ? Number(acc.lastPaymentAmount).toFixed(2).replace(".", ",")
        : ""
    );
    setEditLastDateInput(acc.lastPaymentDateStr || extractCalendarDateStr(acc.lastPaymentDate) || "");
    setEditNotesInput(acc.paymentNotes || "");
    const history = Array.isArray(acc.paymentHistory) ? acc.paymentHistory : [];
    setEditHistoryItems(
      history.map(item => ({
        dateStr: item.dateStr || extractCalendarDateStr(item.date) || getTodayBrazilDateStr(),
        amountStr: Number(item.amount || 0).toFixed(2).replace(".", ","),
        notes: item.notes || "",
        days: item.days ?? null,
        expiresDate: item.expiresDate ?? null,
        recordedBy: item.recordedBy
      }))
    );
    setFeedback(null);
  };

  const handleHistoryItemChange = (
    idx: number,
    field: "dateStr" | "amountStr" | "notes",
    value: string
  ) => {
    setEditHistoryItems(prev => {
      const next = prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it));
      if (field === "amountStr") {
        const sum = next.reduce((acc, it) => {
          const parsed = parseCurrencyInput(it.amountStr);
          return acc + (parsed !== null && parsed > 0 ? parsed : 0);
        }, 0);
        setEditTotalPaidInput((Math.round(sum * 100) / 100).toFixed(2).replace(".", ","));
      }
      return next;
    });
  };

  const handleRemoveHistoryItem = (idx: number) => {
    setEditHistoryItems(prev => {
      const next = prev.filter((_, i) => i !== idx);
      const sum = next.reduce((acc, it) => {
        const parsed = parseCurrencyInput(it.amountStr);
        return acc + (parsed !== null && parsed > 0 ? parsed : 0);
      }, 0);
      setEditTotalPaidInput((Math.round(sum * 100) / 100).toFixed(2).replace(".", ","));
      return next;
    });
  };

  const handleSaveEditPayments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPaymentAccount) return;
    setSavingAction(true);
    setFeedback(null);
    try {
      const sanitizedHistory = editHistoryItems.map(it => ({
        dateStr: it.dateStr,
        amount: parseCurrencyInput(it.amountStr) ?? 0,
        notes: it.notes,
        days: it.days ?? null,
        expiresDate: it.expiresDate ?? null,
        recordedBy: it.recordedBy
      }));

      const res = await fetch(`/api/super-admin/accounts/${editingPaymentAccount.userId}/payments`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          totalPaid: editTotalPaidInput.trim() === "" ? 0 : editTotalPaidInput,
          lastPaymentAmount: editLastAmountInput.trim() === "" ? null : editLastAmountInput,
          lastPaymentDate: editLastDateInput.trim() === "" ? null : editLastDateInput,
          paymentNotes: editNotesInput,
          paymentHistory: sanitizedHistory
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || data.message || "Falha ao salvar valores.");
      }
      setFeedback({
        type: "success",
        text: data.message || `Valores de ${editingPaymentAccount.ownerName} atualizados com sucesso!`
      });
      setEditingPaymentAccount(null);
      await fetchAccounts();
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Erro ao atualizar valores." });
    } finally {
      setSavingAction(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setSavingAction(true);
    setFeedback(null);
    try {
      if (confirmAction.type === "status") {
        const res = await fetch(`/api/super-admin/accounts/${confirmAction.acc.userId}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: confirmAction.nextStatus })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || data.message || "Erro ao atualizar status.");
        }
        setFeedback({ type: "success", text: data.message || "Status atualizado com sucesso!" });
      } else {
        const res = await fetch(`/api/super-admin/accounts/${confirmAction.acc.userId}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || data.message || "Erro ao excluir conta.");
        }
        setFeedback({ type: "success", text: `Conta ${confirmAction.acc.ownerEmail} removida com sucesso.` });
      }
      setConfirmAction(null);
      await fetchAccounts();
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Erro ao executar ação." });
      setConfirmAction(null);
    } finally {
      setSavingAction(false);
    }
  };

  const formatDateBR = (isoOrDateStr?: string | null) => {
    return formatDateStrBR(isoOrDateStr);
  };

  const formatMoneyBR = (val?: number | null) => {
    const num = Number(val || 0);
    return `R$ ${num.toFixed(2).replace(".", ",")}`;
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-amber-950 text-white p-5 rounded-2xl shadow-lg border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={onBack}
            className="p-2 bg-white/10 hover:bg-white/20 rounded-xl text-white transition cursor-pointer"
            title="Voltar ao Painel Principal"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="w-11 h-11 rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center shrink-0">
            <Crown className="w-6 h-6 text-amber-300" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-black tracking-tight text-white">Administrador Supremo</h2>
              <span className="text-[10px] font-bold uppercase tracking-wider bg-amber-400 text-slate-950 px-2 py-0.5 rounded-full">
                Exclusivo
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Controle de assinaturas, pagamentos, ativação e tempo de acesso de todas as contas
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchAccounts}
          disabled={loading}
          className="px-4 py-2 bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Atualizar Contas
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs font-bold ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === "success" ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-slate-700 font-black px-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total de Contas</p>
          <p className="text-2xl font-black text-slate-800 mt-1">{stats.total}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-emerald-100 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">Contas Ativas</p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{stats.active}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-amber-200 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-600">Vencem em até 5 dias</p>
          <p className="text-2xl font-black text-amber-700 mt-1">{stats.expiringSoon}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-red-100 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-red-500">Pendentes / Bloqueadas</p>
          <p className="text-2xl font-black text-red-600 mt-1">{stats.pending + stats.blockedOrExpired}</p>
        </div>
        <div className="col-span-2 md:col-span-1 bg-gradient-to-br from-emerald-600 to-emerald-700 p-4 rounded-2xl shadow-sm text-white">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-100">Total Recebido (PIX)</p>
          <p className="text-xl font-black mt-1 font-mono">{formatMoneyBR(stats.totalReceived)}</p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "all", label: `Todas (${stats.total})` },
            { id: "pendente", label: `Pendentes (${stats.pending})` },
            { id: "expiring_soon", label: `Vencendo ≤ 5d (${stats.expiringSoon})` },
            { id: "ativo", label: `Ativas (${stats.active})` },
            { id: "expired_blocked", label: `Vencidas / Bloqueadas (${stats.blockedOrExpired})` }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                statusFilter === tab.id
                  ? "bg-slate-900 text-white shadow-xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar loja, nome ou e-mail..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-amber-400"
          />
        </div>
      </div>

      {/* Accounts List */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 font-semibold">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white p-12 rounded-2xl border border-slate-100 text-center text-xs text-slate-500">
          Carregando todas as contas registradas...
        </div>
      ) : filteredAccounts.length === 0 ? (
        <div className="bg-white p-12 rounded-2xl border border-slate-100 text-center text-xs text-slate-500">
          Nenhuma conta encontrada para este filtro.
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredAccounts.map(acc => {
            const isExpanded = expandedStoreId === acc.companyId;
            const expDisplayDate = acc.expiresDate || acc.expiresAt;
            const payDisplayDate = acc.lastPaymentDateStr || acc.lastPaymentDate;
            const isExpiringSoon =
              !acc.isMasterStore &&
              acc.status === "ativo" &&
              acc.daysRemaining !== null &&
              acc.daysRemaining >= 0 &&
              acc.daysRemaining <= 5;

            const statusColor = acc.isMasterStore
              ? "bg-amber-100 text-amber-900 border-amber-300"
              : acc.status === "pendente"
                ? "bg-amber-50 text-amber-800 border-amber-200"
                : acc.status === "bloqueado" || acc.isExpired
                  ? "bg-red-50 text-red-700 border-red-200"
                  : isExpiringSoon
                    ? "bg-amber-50 text-amber-800 border-amber-300"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200";

            const statusLabel = acc.isMasterStore
              ? "Administrador Supremo • Permanente"
              : acc.status === "pendente"
                ? "Aguardando Ativação / Pagamento"
                : acc.status === "bloqueado"
                  ? "Conta Bloqueada"
                  : acc.isExpired
                    ? "Tempo Expirado"
                    : expDisplayDate
                      ? `Ativa • ${acc.daysRemaining !== null && acc.daysRemaining > 0 ? `Restam ${acc.daysRemaining} dia(s)` : "Vence hoje"}`
                      : "Ativa • Sem vencimento";

            return (
              <div
                key={acc.companyId + "-" + acc.userId}
                className={`bg-white rounded-2xl border shadow-sm transition overflow-hidden ${
                  acc.status === "pendente"
                    ? "border-amber-300 ring-1 ring-amber-200/60"
                    : isExpiringSoon
                      ? "border-amber-400 ring-1 ring-amber-300/70"
                      : acc.isExpired || acc.status === "bloqueado"
                        ? "border-red-300"
                        : acc.isMasterStore
                          ? "border-amber-200"
                          : "border-slate-150"
                }`}
              >
                {/* 5-DAY EXPIRATION REMINDER STRIP DIRECTLY ON TOP OF THE ACCOUNT */}
                {isExpiringSoon && (
                  <div
                    className={`px-4 py-2 text-xs font-extrabold flex flex-wrap items-center justify-between gap-2 border-b ${
                      acc.daysRemaining === 0
                        ? "bg-red-600 text-white border-red-700"
                        : "bg-amber-100 text-amber-950 border-amber-300"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Bell className="w-4 h-4 shrink-0" />
                      <span>
                        {acc.daysRemaining === 0
                          ? `AVISO: O pagamento desta conta vence HOJE (${formatDateBR(expDisplayDate)})!`
                          : acc.daysRemaining === 1
                            ? `AVISO: Falta 1 dia para expirar o pagamento desta conta (Vence em ${formatDateBR(expDisplayDate)})`
                            : `AVISO: Faltam ${acc.daysRemaining} dias para expirar o pagamento desta conta (Vence em ${formatDateBR(expDisplayDate)})`}
                      </span>
                    </div>
                    <span className="text-[11px] uppercase tracking-wider opacity-90">
                      Lembrete de Renovação PIX
                    </span>
                  </div>
                )}

                {!acc.isMasterStore && acc.isExpired && acc.status !== "bloqueado" && (
                  <div className="px-4 py-2 text-xs font-extrabold bg-red-50 text-red-800 border-b border-red-200 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>
                      Pagamento expirado em {formatDateBR(expDisplayDate)} — Acesso bloqueado até a renovação do PIX.
                    </span>
                  </div>
                )}

                <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Left: Identity & Metrics */}
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-sm text-slate-900">
                        <Store className="w-4 h-4 text-slate-500 shrink-0" />
                        {acc.companyName}
                      </span>
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${statusColor}`}>
                        {statusLabel}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>
                        <strong>Responsável:</strong> {acc.ownerName}
                      </span>
                      <span className="font-mono text-[11px] text-slate-700 bg-slate-100 px-2 py-0.5 rounded-lg">
                        {acc.ownerEmail}
                      </span>
                      {acc.phone && <span>WhatsApp: {acc.phone}</span>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
                        <Users className="w-3.5 h-3.5 text-blue-500" />
                        {acc.employeesCount} funcionário(s)
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
                        <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
                        {acc.clientsCount} cliente(s)
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
                        <FileText className="w-3.5 h-3.5 text-indigo-500" />
                        {acc.ordersCount} OS
                      </span>

                      {!acc.isMasterStore && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
                          <Calendar className="w-3.5 h-3.5 text-amber-500" />
                          {expDisplayDate ? `Vence em: ${formatDateBR(expDisplayDate)}` : "Sem data de expiração"}
                        </span>
                      )}

                      {payDisplayDate && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                          <DollarSign className="w-3.5 h-3.5" />
                          PIX em {formatDateBR(payDisplayDate)}
                          {acc.lastPaymentAmount !== null && acc.lastPaymentAmount !== undefined
                            ? ` • ${formatMoneyBR(acc.lastPaymentAmount)}`
                            : ""}
                          {acc.daysPaid ? ` (${acc.daysPaid}d)` : ""}
                        </span>
                      )}

                      {!acc.isMasterStore && (
                        <button
                          type="button"
                          onClick={() => openEditPaymentsModal(acc)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 font-bold transition cursor-pointer"
                          title="Clique para editar ou corrigir o valor já recebido desta conta"
                        >
                          <span>Total pago: {formatMoneyBR(acc.totalPaid ?? acc.lastPaymentAmount ?? 0)}</span>
                          <Pencil className="w-3 h-3 opacity-80" />
                        </button>
                      )}
                    </div>

                    {acc.paymentNotes && (
                      <p className="text-[11px] text-slate-500 italic">
                        Obs: {acc.paymentNotes}
                      </p>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {acc.employeesCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedStoreId(isExpanded ? null : acc.companyId)}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5" />
                        Ver Equipe
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    )}

                    {!acc.isMasterStore && (
                      <>
                        <button
                          type="button"
                          onClick={() => openTimeModal(acc)}
                          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          {acc.status === "pendente" ? "Ativar & Botar Tempo" : "Botar Tempo / Renovar"}
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditPaymentsModal(acc)}
                          className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                          title="Editar valores recebidos, último PIX e histórico"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Editar Valores
                        </button>

                        {acc.status !== "bloqueado" ? (
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(acc, "bloqueado")}
                            className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                            title="Bloquear ou pausar acesso desta loja"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            Bloquear
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(acc, "ativo")}
                            className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Desbloquear
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleDeleteAccount(acc)}
                          className="p-2 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded-xl transition cursor-pointer"
                          title="Excluir conta"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Expandable Employees Drawer */}
                {isExpanded && acc.employees.length > 0 && (
                  <div className="bg-slate-50 border-t border-slate-100 px-5 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Funcionários vinculados a {acc.companyName}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {acc.employees.map(emp => (
                        <div key={emp.id} className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-800 truncate">{emp.name}</p>
                            <p className="text-[11px] text-slate-500 truncate">{emp.email}</p>
                          </div>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 shrink-0">
                            {emp.role === "admin" ? "Admin" : "Funcionário"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Activate / Set Time Modal */}
      {selectedAccount && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">
                    Ativar Conta & Definir Tempo
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedAccount.companyName} ({selectedAccount.ownerEmail})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAccount(null)}
                className="text-slate-400 hover:text-slate-700 font-black p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmActivate} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
              {/* Data em que fez o pagamento PIX */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Data do Pagamento PIX (Base da Contagem)
                  </label>
                  <div className="flex items-center gap-1.5">
                    {paymentDateInput !== modalPreview.todayBr && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentDateInput(modalPreview.todayBr);
                          if (timeMode === "days") {
                            setCustomDateInput(addDaysToDateStr(modalPreview.todayBr, Number(daysInput) || 30));
                          }
                        }}
                        className="text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-lg cursor-pointer"
                      >
                        Usar Hoje ({formatDateBR(modalPreview.todayBr)})
                      </button>
                    )}
                    {selectedAccount.lastPaymentDateStr && selectedAccount.lastPaymentDateStr !== paymentDateInput && (
                      <button
                        type="button"
                        onClick={() => {
                          const prevPix = selectedAccount.lastPaymentDateStr!;
                          setPaymentDateInput(prevPix);
                          if (timeMode === "days") {
                            setCustomDateInput(addDaysToDateStr(prevPix, Number(daysInput) || 30));
                          }
                        }}
                        className="text-[10px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-200 px-2 py-0.5 rounded-lg cursor-pointer"
                      >
                        Último PIX ({formatDateBR(selectedAccount.lastPaymentDateStr)})
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="date"
                  required
                  value={paymentDateInput}
                  onChange={(e) => {
                    const nextPayDate = e.target.value;
                    setPaymentDateInput(nextPayDate);
                    if (timeMode === "days" && nextPayDate) {
                      setCustomDateInput(addDaysToDateStr(nextPayDate, Number(daysInput) || 30));
                    }
                  }}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Ex: Se pagou dia 30 e escolher 30 dias, a conta contará 30 dias exatos a partir dessa data.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Escolha o Tipo de Liberação
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTimeMode("days")}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-left transition cursor-pointer ${
                      timeMode === "days"
                        ? "bg-emerald-50 border-emerald-500 text-emerald-800"
                        : "bg-slate-50 border-slate-200 text-slate-600"
                    }`}
                  >
                    Contar do PIX (Dias)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeMode("renew")}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-left transition cursor-pointer ${
                      timeMode === "renew"
                        ? "bg-emerald-50 border-emerald-500 text-emerald-800"
                        : "bg-slate-50 border-slate-200 text-slate-600"
                    }`}
                  >
                    Somar ao Saldo Atual
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTimeMode("date");
                      if (modalPreview.previewExpDate) {
                        setCustomDateInput(modalPreview.previewExpDate);
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-left transition cursor-pointer ${
                      timeMode === "date"
                        ? "bg-emerald-50 border-emerald-500 text-emerald-800"
                        : "bg-slate-50 border-slate-200 text-slate-600"
                    }`}
                  >
                    Data de Vencimento Fixa
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeMode("lifetime")}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-left flex items-center gap-1.5 transition cursor-pointer ${
                      timeMode === "lifetime"
                        ? "bg-amber-50 border-amber-500 text-amber-900"
                        : "bg-slate-50 border-slate-200 text-slate-600"
                    }`}
                  >
                    <InfinityIcon className="w-4 h-4" />
                    Sem Vencimento
                  </button>
                </div>
              </div>

              {(timeMode === "days" || timeMode === "renew") && (
                <div className="space-y-2.5">
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Quantidade de Dias
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: "7 dias (Teste)", val: "7" },
                      { label: "15 dias", val: "15" },
                      { label: "30 dias (1 Mês)", val: "30" },
                      { label: "90 dias (3 Meses)", val: "90" },
                      { label: "180 dias", val: "180" },
                      { label: "365 dias (1 Ano)", val: "365" }
                    ].map(preset => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => {
                          setDaysInput(preset.val);
                          if (monthlyPlanCalcInput) applyMonthlyCalculator(monthlyPlanCalcInput, preset.val);
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          daysInput === preset.val
                            ? "bg-slate-900 text-white border-slate-900"
                            : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    required
                    value={daysInput}
                    onChange={(e) => {
                      setDaysInput(e.target.value);
                      if (monthlyPlanCalcInput) applyMonthlyCalculator(monthlyPlanCalcInput, e.target.value);
                    }}
                    placeholder="Ou digite a quantidade de dias"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              )}

              {timeMode === "date" && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Data Limite de Vencimento
                  </label>
                  <input
                    type="date"
                    required
                    value={customDateInput}
                    onChange={(e) => setCustomDateInput(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              )}

              {/* Payment Value & Proportional Calculator */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  <Calculator className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Cálculo do Pagamento PIX</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Plano Mensal (Opcional p/ Calcular)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={monthlyPlanCalcInput}
                      onChange={(e) => {
                        setMonthlyPlanCalcInput(e.target.value);
                        const daysForCalc =
                          timeMode === "date" ? String(modalPreview.totalDays || 30) : daysInput;
                        applyMonthlyCalculator(e.target.value, daysForCalc);
                      }}
                      placeholder="Ex: 59,90 por 30 dias"
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Valor Pago no PIX (R$)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={paymentAmountInput}
                      onChange={(e) => setPaymentAmountInput(e.target.value)}
                      placeholder="Ex: 59,90"
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                    Observação do Pagamento
                  </label>
                  <input
                    type="text"
                    value={paymentNotesInput}
                    onChange={(e) => setPaymentNotesInput(e.target.value)}
                    placeholder="Ex: PIX confirmado"
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={recordPaymentFlag}
                    onChange={(e) => setRecordPaymentFlag(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Somar este valor no histórico e total pago da conta</span>
                </label>
              </div>

              {/* Live Calculation Summary Box */}
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-xs space-y-1.5 text-emerald-950">
                <div className="flex items-center justify-between">
                  <span className="text-emerald-800 font-semibold">Pagamento PIX em:</span>
                  <span className="font-extrabold">{formatDateBR(modalPreview.payDate)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-emerald-800 font-semibold">Data de Vencimento:</span>
                  <span className="font-extrabold">
                    {modalPreview.previewExpDate
                      ? formatDateBR(modalPreview.previewExpDate)
                      : "Sem vencimento (Vitalício)"}
                  </span>
                </div>
                {modalPreview.previewExpDate && modalPreview.remainingFromToday !== null && (
                  <div className="flex items-center justify-between">
                    <span className="text-emerald-800 font-semibold">
                      Saldo a partir de hoje ({formatDateBR(modalPreview.todayBr)}):
                    </span>
                    <span className={`font-black ${modalPreview.remainingFromToday < 0 ? "text-red-600" : "text-emerald-700"}`}>
                      {modalPreview.remainingFromToday > 0
                        ? `Restam ${modalPreview.remainingFromToday} dia(s)`
                        : modalPreview.remainingFromToday === 0
                          ? "Vence hoje"
                          : `Expirado há ${Math.abs(modalPreview.remainingFromToday)} dia(s)`}
                      {timeMode === "renew" ? ` (+${modalPreview.totalDays}d somados)` : ""}
                    </span>
                  </div>
                )}
                {modalPreview.parsedPaid !== null && (
                  <div className="flex items-center justify-between pt-1 border-t border-emerald-200/70">
                    <span className="text-emerald-800 font-semibold">Valor calculado:</span>
                    <span className="font-black text-emerald-700">
                      {formatMoneyBR(modalPreview.parsedPaid)}
                      {modalPreview.perDayValue !== null
                        ? ` (${formatMoneyBR(modalPreview.perDayValue)}/dia)`
                        : ""}
                    </span>
                  </div>
                )}
                {modalPreview.projectedTotal > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-emerald-800">
                    <span>Total acumulado desta conta:</span>
                    <span className="font-bold">{formatMoneyBR(modalPreview.projectedTotal)}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedAccount(null)}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAction}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm transition cursor-pointer disabled:opacity-60 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {savingAction ? "Salvando..." : "Salvar e Ativar Conta"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Payments / Received Values Modal */}
      {editingPaymentAccount && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                  <DollarSign className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">
                    Editar Valores Recebidos
                  </h3>
                  <p className="text-xs text-slate-500">
                    {editingPaymentAccount.companyName} ({editingPaymentAccount.ownerEmail})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingPaymentAccount(null)}
                className="text-slate-400 hover:text-slate-700 font-black p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveEditPayments} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
              <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-bold text-blue-900 uppercase tracking-wider">
                    Total Já Recebido desta Conta (R$)
                  </label>
                  <div className="flex items-center gap-1.5">
                    {editLastAmountInput && (
                      <button
                        type="button"
                        onClick={() => setEditTotalPaidInput(editLastAmountInput)}
                        className="text-[10px] font-bold text-blue-700 bg-white hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-lg cursor-pointer"
                      >
                        Igualar ao Último PIX
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditTotalPaidInput("0,00")}
                      className="text-[10px] font-bold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-lg cursor-pointer"
                    >
                      Zerar (0,00)
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={editTotalPaidInput}
                  onChange={(e) => setEditTotalPaidInput(e.target.value)}
                  placeholder="Ex: 60,00"
                  className="w-full p-2.5 bg-white border border-blue-200 rounded-xl text-sm font-black text-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[11px] text-blue-800/80">
                  Este valor é somado diretamente no cartão &quot;Total Recebido (PIX)&quot; lá em cima.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                    Valor do Último PIX (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editLastAmountInput}
                    onChange={(e) => setEditLastAmountInput(e.target.value)}
                    placeholder="Ex: 60,00"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-emerald-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                    Data do Último PIX
                  </label>
                  <input
                    type="date"
                    value={editLastDateInput}
                    onChange={(e) => setEditLastDateInput(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Observação do Pagamento
                </label>
                <input
                  type="text"
                  value={editNotesInput}
                  onChange={(e) => setEditNotesInput(e.target.value)}
                  placeholder="Ex: PIX confirmado"
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {editHistoryItems.length > 0 && (
                <div className="space-y-2 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      Histórico de Lançamentos ({editHistoryItems.length})
                    </label>
                    <span className="text-[10px] text-slate-400">
                      Editar ou excluir recalcula o total
                    </span>
                  </div>
                  <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {editHistoryItems.map((item, idx) => (
                      <div key={idx} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center gap-2">
                        <input
                          type="date"
                          value={item.dateStr}
                          onChange={(e) => handleHistoryItemChange(idx, "dateStr", e.target.value)}
                          className="p-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700"
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={item.amountStr}
                          onChange={(e) => handleHistoryItemChange(idx, "amountStr", e.target.value)}
                          placeholder="Valor"
                          className="w-24 p-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-emerald-700"
                        />
                        <input
                          type="text"
                          value={item.notes}
                          onChange={(e) => handleHistoryItemChange(idx, "notes", e.target.value)}
                          placeholder="Obs."
                          className="flex-1 min-w-[90px] p-1.5 bg-white border border-slate-200 rounded-lg text-[11px] text-slate-700"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveHistoryItem(idx)}
                          className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition cursor-pointer"
                          title="Remover este lançamento"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingPaymentAccount(null)}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAction}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm transition cursor-pointer disabled:opacity-60 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {savingAction ? "Salvando..." : "Salvar Valores"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* IN-APP CONFIRMATION MODAL (IFRAME SAFE) */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                confirmAction.type === "delete" ? "bg-red-100 text-red-600" : "bg-amber-100 text-amber-700"
              }`}>
                {confirmAction.type === "delete" ? <Trash2 className="w-5 h-5" /> : <Ban className="w-5 h-5" />}
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  {confirmAction.type === "delete"
                    ? "Excluir Acesso da Conta"
                    : confirmAction.nextStatus === "bloqueado"
                    ? "Bloquear Acesso da Conta"
                    : "Alterar Status da Conta"}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {confirmAction.type === "delete"
                    ? `Tem certeza que deseja excluir o acesso de "${confirmAction.acc.ownerEmail}" (${confirmAction.acc.companyName})? Isso remove o administrador da lista de login sem apagar os dados da loja.`
                    : `Deseja ${
                        confirmAction.nextStatus === "bloqueado"
                          ? "bloquear/pausar"
                          : confirmAction.nextStatus === "ativo"
                          ? "reativar"
                          : "colocar em pendente"
                      } a loja "${confirmAction.acc.companyName}" (${confirmAction.acc.ownerEmail})?`}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={savingAction}
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingAction}
                onClick={executeConfirmedAction}
                className={`px-4 py-2 text-white rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-60 ${
                  confirmAction.type === "delete" ? "bg-red-600 hover:bg-red-700" : "bg-slate-900 hover:bg-slate-800"
                }`}
              >
                {savingAction ? "Processando..." : "Confirmar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
