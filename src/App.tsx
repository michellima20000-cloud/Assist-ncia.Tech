import React, { useState, useEffect } from "react";
import {
  Printer, LogOut, ShieldAlert, CheckCircle, Clock, PlusCircle, Hammer, ArrowRight,
  Calendar, FileText, UserCheck, ShieldCheck, RefreshCw, Barcode, HelpCircle, QrCode,
  ShoppingBag, MessageSquare, Eye, EyeOff, Moon, Sun, Palette, ClipboardCheck, Crown, AlertTriangle
} from "lucide-react";
import { User, Atendimento, DashboardStats, ThemeConfig } from "./types";
import { DEFAULT_THEME, getStoredTheme, applyThemeToDOM, persistTheme, getHeaderBackground } from "./lib/theme";
import { setAuthSession, clearAuthSession, getAuthUser, getAuthToken, getActiveCompanyId } from "./lib/authSession";
import { getDaysRemainingFromExpiration, formatDateStrBR } from "./lib/dateUtils";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { auth } from "./lib/firebase";

// Component imports
import Login from "./components/Login";
import Entrada from "./components/Entrada";
import AtendimentosAndamento from "./components/AtendimentosAndamento";
import Saida from "./components/Saida";
import PagamentoScreen from "./components/PagamentoScreen";
import AdminPanel from "./components/AdminPanel";
import Agendamentos from "./components/Agendamentos";
import ChecklistScreen from "./components/ChecklistScreen";
import Clientes from "./components/Clientes";
import PrinterConfig from "./components/PrinterConfig";
import ReceiptModal from "./components/ReceiptModal";
import Vendas from "./components/Vendas";
import FeedbackAutomation from "./components/FeedbackAutomation";
import ListaReposicao from "./components/ListaReposicao";
import Personalizacao from "./components/Personalizacao";
import { ExpensesModal } from "./components/ExpensesModal";
import FaturamentoDetalhadoModal from "./components/FaturamentoDetalhadoModal";
import AparelhosStatusModal from "./components/AparelhosStatusModal";
import StandalonePrintChecklist from "./components/StandalonePrintChecklist";
import SuperAdminPanel from "./components/SuperAdminPanel";
import { PWAInstallButton } from "./components/PWAInstallButton";

type ActiveTab =
  | "dashboard"
  | "entrada"
  | "atendimento"
  | "saida"
  | "pagamento"
  | "checklist"
  | "agendar"
  | "orcamento"
  | "clientes"
  | "revisao"
  | "admin"
  | "super_admin"
  | "printer"
  | "vendas"
  | "feedback"
  | "reposicao"
  | "personalizacao";

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(() => getAuthUser());
  const [token, setToken] = useState<string | null>(() => getAuthToken());
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      const savedTab = (localStorage.getItem("active_tab") || sessionStorage.getItem("active_tab")) as ActiveTab;
      if (savedTab) return savedTab;
    } catch (_) {}
    return "dashboard";
  });

  useEffect(() => {
    try {
      localStorage.setItem("active_tab", activeTab);
      sessionStorage.setItem("active_tab", activeTab);
    } catch (_) {}
  }, [activeTab]);

  useEffect(() => {
    if (
      activeTab === "super_admin" &&
      currentUser &&
      !(currentUser.isSuperAdmin || currentUser.email?.toLowerCase() === "michel.lima20000@gmail.com")
    ) {
      setActiveTab("dashboard");
    }
  }, [activeTab, currentUser]);
  const [atendimentoFlowMode, setAtendimentoFlowMode] = useState<"atendimento" | "saida">("atendimento");
  const [hideValues, setHideValues] = useState<boolean>(() => {
    return localStorage.getItem("hideValues") === "true";
  });
  const [isExpensesModalOpen, setIsExpensesModalOpen] = useState(false);
  const [isFaturamentoModalOpen, setIsFaturamentoModalOpen] = useState(false);
  const [isAparelhosModalOpen, setIsAparelhosModalOpen] = useState(false);
  const [aparelhosModalInitialTab, setAparelhosModalInitialTab] = useState<"na_assistencia" | "entrega">("na_assistencia");

  useEffect(() => {
    localStorage.setItem("hideValues", String(hideValues));
  }, [hideValues]);

  const [stats, setStats] = useState<DashboardStats>({
    naAssistenciaCount: 0,
    entregaCount: 0,
    financials: { cash: 0, card: 0, pending: 0, expenses: 0, totalCollected: 0 }
  });
  const [readyFeedbackCount, setReadyFeedbackCount] = useState<number>(0);

  // Theme & Appearance Management
  const [theme, setTheme] = useState<ThemeConfig>(DEFAULT_THEME);

  useEffect(() => {
    if (!currentUser) {
      setTheme(DEFAULT_THEME);
      applyThemeToDOM(DEFAULT_THEME);
      return;
    }

    const cachedTheme = getStoredTheme();
    setTheme(cachedTheme);
    applyThemeToDOM(cachedTheme);

    let cancelled = false;
    fetch("/api/config/theme")
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!cancelled && data && data.mode) {
          setTheme(data);
          applyThemeToDOM(data);
          try {
            localStorage.setItem(`tech_system_theme_${getActiveCompanyId()}`, JSON.stringify(data));
          } catch (_) {}
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.companyId]);

  const handleThemeChange = (newTheme: ThemeConfig) => {
    setTheme(newTheme);
    applyThemeToDOM(newTheme);
  };

  const handleToggleThemeMode = () => {
    const nextMode = theme.mode === "light" ? "black" : "light";
    const updated: ThemeConfig = {
      ...theme,
      mode: nextMode,
      headerColor: nextMode === "black" && theme.headerColor === "#1E88E5" ? "#111827" : (nextMode === "light" && theme.headerColor === "#111827" ? "#1E88E5" : theme.headerColor)
    };
    setTheme(updated);
    persistTheme(updated);
  };

  // Selected Order for Saida / Payment flows
  const [selectedAtendimento, setSelectedAtendimento] = useState<Atendimento | null>(null);
  const [tempNotesFin, setTempNotesFin] = useState("");

  // Receipt Modal simulator states
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptTitle, setReceiptTitle] = useState("");
  const [receiptContent, setReceiptContent] = useState("");
  const [receiptPhone, setReceiptPhone] = useState("");
  const [receiptClientName, setReceiptClientName] = useState("");

  const [publicOSLoading, setPublicOSLoading] = useState(false);

  // Load public OS tracking if present in URL (safe non-PII lookup)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const osParam = params.get("os") || params.get("control");
    if (osParam) {
      setPublicOSLoading(true);
      fetch(`/api/public/track?os=${encodeURIComponent(osParam)}`)
        .then(async (res) => {
          if (!res.ok) return null;
          return res.json();
        })
        .then((found) => {
          if (found && found.controlNumber) {
            const recStr = `ACOMPANHAMENTO DE ORDEM DE SERVIÇO
CONTROLE: ${found.controlNumber}
STATUS: ${found.detailedStatus || (found.status === "entrega" ? "Pronto / Entregue" : "Em andamento na assistência")}
APARELHO: ${found.item} ${found.brand} ${found.model}
DEFEITO: ${found.defeito || "Avaliação técnica"}
ENTRADA: ${new Date(found.entryDate).toLocaleString("pt-BR")}
${found.exitDate ? `SAÍDA: ${new Date(found.exitDate).toLocaleString("pt-BR")}\n` : ""}SERVIÇOS REGISTRADOS:
${(found.services || []).length > 0 ? (found.services || []).map((s: any) => `- ${s.name}: R$ ${Number(s.price || 0).toFixed(2)}`).join("\n") : "- Em avaliação"}
TOTAL ESTIMADO: R$ ${Number(found.totalAmount || 0).toFixed(2)}`;

            triggerReceiptPreview(
              "Acompanhamento de Ordem de Serviço",
              recStr,
              "",
              ""
            );
          } else {
            alert("Ordem de serviço não encontrada.");
          }
          setPublicOSLoading(false);
        })
        .catch(err => {
          console.error("Error in public tracking lookup:", err);
          setPublicOSLoading(false);
        });
    }
  }, []);

  // Restore Firebase/Google session into in-memory auth state on page load
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser && fbUser.email && !getAuthUser()) {
        try {
          const idToken = await fbUser.getIdToken();
          const res = await fetch("/api/auth/firebase-login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: fbUser.email,
              name: fbUser.displayName || fbUser.email.split("@")[0],
              uid: fbUser.uid,
              idToken
            })
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.user && data?.token) {
              setAuthSession(data.user, data.token);
              setCurrentUser(data.user);
              setToken(data.token);
            }
          }
        } catch (err) {
          console.warn("Falha ao restaurar sessão Firebase:", err);
        }
      }
    });
    return () => unsubscribe();
  }, []);

  // Fetch stats from backend
  const fetchStats = async () => {
    try {
      const todayStr = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD local format
      const offset = new Date().getTimezoneOffset();
      const [resStats, resFeedbacks] = await Promise.all([
        fetch(`/api/stats?today=${todayStr}&offset=${offset}`),
        fetch("/api/feedbacks")
      ]);
      if (resStats.ok) {
        const data = await resStats.json();
        setStats(data);
      }
      if (resFeedbacks.ok) {
        const fbList = await resFeedbacks.json();
        const now = Date.now();
        const ready = (fbList || []).filter((f: any) => f.status === "pending" && new Date(f.scheduledTime).getTime() <= now).length;
        setReadyFeedbackCount(ready);
      }
    } catch (err) {
      console.error("Erro ao carregar dados do painel", err);
    }
  };

  useEffect(() => {
    if (currentUser) {
      fetchStats();
    }
  }, [currentUser, activeTab]);

  // Keep currentUser expiration & status fresh from /api/auth/me
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    fetch("/api/auth/me")
      .then(async res => {
        if (res.status === 401) {
          const fbUser = auth.currentUser;
          if (fbUser && fbUser.email) {
            try {
              const idToken = await fbUser.getIdToken();
              const refreshRes = await fetch("/api/auth/firebase-login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  email: fbUser.email,
                  name: fbUser.displayName || fbUser.email.split("@")[0],
                  uid: fbUser.uid,
                  idToken
                })
              });
              if (refreshRes.ok) {
                const refreshData = await refreshRes.json();
                if (!cancelled && refreshData?.user && refreshData?.token) {
                  setAuthSession(refreshData.user, refreshData.token);
                  setCurrentUser(refreshData.user);
                  setToken(refreshData.token);
                  return null;
                }
              }
            } catch (_) {}
          }
          handleLogout();
          return null;
        }
        return res.ok ? res.json() : null;
      })
      .then(data => {
        if (!cancelled && data?.user) {
          const mergedUser: User = { ...currentUser, ...data.user };
          const activeToken = getAuthToken() || token || "";
          if (activeToken) {
            setAuthSession(mergedUser, activeToken);
          }
          if (
            mergedUser.expiresDate !== currentUser.expiresDate ||
            mergedUser.expiresAt !== currentUser.expiresAt ||
            mergedUser.daysRemaining !== currentUser.daysRemaining
          ) {
            setCurrentUser(mergedUser);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, activeTab]);

  const handleLoginSuccess = (user: User, userToken: string) => {
    setAuthSession(user, userToken);
    setCurrentUser(user);
    setToken(userToken);
    setActiveTab("dashboard");
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem(`os_entrada_draft_${getActiveCompanyId()}`);
      localStorage.removeItem("os_entrada_draft");
      localStorage.removeItem("active_tab");
      sessionStorage.removeItem("active_tab");
    } catch (_) {}
    clearAuthSession();
    signOut(auth).catch(() => {});
    setCurrentUser(null);
    setToken(null);
    setStats({
      naAssistenciaCount: 0,
      entregaCount: 0,
      financials: { cash: 0, card: 0, pending: 0, expenses: 0, totalCollected: 0 }
    });
    setReadyFeedbackCount(0);
    setSelectedAtendimento(null);
    setTheme(DEFAULT_THEME);
    applyThemeToDOM(DEFAULT_THEME);
    setActiveTab("dashboard");
  };

  // Callback helper for receipt modals triggered from other panels
  const triggerReceiptPreview = (title: string, content: string, phone: string = "", clientName: string = "") => {
    setReceiptTitle(title);
    setReceiptContent(content);
    setReceiptPhone(phone);
    setReceiptClientName(clientName);
    setReceiptOpen(true);
  };

  const params = new URLSearchParams(window.location.search);
  const printChecklistParam = params.get("print_checklist");
  if (printChecklistParam) {
    return (
      <StandalonePrintChecklist
        checklistId={printChecklistParam}
        onBack={() => {
          window.location.href = window.location.pathname;
        }}
        companyName={theme.companyName || "ASSISTÊNCIA TÉCNICA ESPECIALIZADA"}
        companyPhone=""
        companyCnpj=""
      />
    );
  }

  const hasOsParam = params.has("os") || params.has("control");

  if (!currentUser) {
    if (hasOsParam) {
      return (
        <div className="min-h-screen bg-slate-950 flex flex-col font-sans text-slate-100 p-4 justify-center items-center">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-12 h-12 bg-blue-500/10 text-blue-400 rounded-2xl flex items-center justify-center mx-auto">
              <QrCode className="w-6 h-6 animate-pulse" />
            </div>
            <h1 className="text-lg font-black tracking-tight text-white">Minha Assistência.Tech</h1>
            <p className="text-xs text-slate-400">Portal do Cliente • Acompanhamento Online</p>
            <div className="py-2">
              <p className="text-xs text-[#1E88E5] font-bold">Carregando Ordem de Serviço Nº {params.get("os") || params.get("control")}</p>
            </div>
            <button
              onClick={() => {
                window.location.search = "";
              }}
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl uppercase tracking-wider transition"
            >
              Ir para Tela de Login
            </button>
          </div>

          <ReceiptModal
            isOpen={receiptOpen}
            onClose={() => {
              setReceiptOpen(false);
              window.location.search = "";
            }}
            title={receiptTitle}
            content={receiptContent}
            phone={receiptPhone}
            clientName={receiptClientName}
          />
        </div>
      );
    }
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  const isAdmin = currentUser.role === "admin";
  const isSuperAdmin = Boolean(
    currentUser.isSuperAdmin || currentUser.email?.toLowerCase() === "michel.lima20000@gmail.com"
  );
  const accountExpiration = !isSuperAdmin
    ? getDaysRemainingFromExpiration(currentUser.expiresAt, currentUser.expiresDate)
    : { daysRemaining: null, isExpired: false, expiresDateStr: null };
  const showExpirationReminder =
    !isSuperAdmin &&
    accountExpiration.daysRemaining !== null &&
    accountExpiration.daysRemaining >= 0 &&
    accountExpiration.daysRemaining <= 5;

  return (
    <div className={`min-h-screen flex flex-col font-sans transition-colors duration-200 ${
      theme.mode === "pure_black" ? "bg-black text-white" : theme.mode === "black" ? "bg-[#0b0f17] text-slate-100" : "bg-slate-50 text-slate-800"
    }`}>
      {/* HEADER SECTION */}
      <header
        style={{ background: getHeaderBackground(theme) }}
        className="text-white shadow-md select-none transition-colors duration-200 no-print print:hidden"
      >
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {theme.logoUrl && theme.showLogoInHeader !== false ? (
              <img
                src={theme.logoUrl}
                alt="Logo da Loja"
                className="w-9 h-9 rounded-xl object-contain bg-white/10 p-0.5 border border-white/20 shadow-xs"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center font-bold text-lg text-white border border-white/20">
                M
              </div>
            )}
            <div>
              <h1 className="text-base font-extrabold tracking-tight">
                {theme.companyName || "Minha Assistência.Tech"}
              </h1>
              <p className="text-[10px] text-blue-100 font-semibold uppercase tracking-wider">Módulos Conectados</p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right hidden sm:block">
              <p className="text-xs font-bold leading-none">{currentUser.name}</p>
              <div className="flex items-center justify-end gap-1.5 mt-1">
                <span className="text-[9px] bg-white/15 px-1.5 py-0.5 rounded-full text-blue-50 font-bold uppercase tracking-wider inline-block">
                  {isSuperAdmin ? "Admin Supremo" : isAdmin ? "Administrador" : "Funcionário"}
                </span>
                {!isSuperAdmin && accountExpiration.expiresDateStr && (
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold inline-block ${
                      showExpirationReminder
                        ? "bg-amber-400 text-slate-950 animate-pulse"
                        : "bg-emerald-400/20 text-emerald-100"
                    }`}
                    title="Validade da assinatura da loja"
                  >
                    {showExpirationReminder
                      ? accountExpiration.daysRemaining === 0
                        ? `Vence HOJE (${formatDateStrBR(accountExpiration.expiresDateStr)})`
                        : `Falta(m) ${accountExpiration.daysRemaining}d • Vence ${formatDateStrBR(accountExpiration.expiresDateStr)}`
                      : `Até ${formatDateStrBR(accountExpiration.expiresDateStr)}`}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <PWAInstallButton />
              {isSuperAdmin && (
                <button
                  onClick={() => setActiveTab("super_admin")}
                  className={`px-2.5 py-1.5 rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer border ${
                    activeTab === "super_admin"
                      ? "bg-amber-400 text-slate-950 border-amber-200 font-black shadow-md"
                      : "bg-amber-500/25 hover:bg-amber-500/40 border-amber-300/40 text-amber-100 font-bold"
                  }`}
                  title="Administrador Supremo — Gerenciar Contas, Ativações e Tempo de Acesso"
                >
                  <Crown className={`w-4 h-4 shrink-0 ${activeTab === "super_admin" ? "text-slate-950" : "text-amber-300"}`} />
                  <span className="text-xs font-extrabold hidden md:inline">SUPREMO</span>
                </button>
              )}
              <button
                onClick={() => setHideValues(prev => !prev)}
                className={`p-2 rounded-xl text-white transition flex items-center justify-center cursor-pointer ${
                  hideValues
                    ? "bg-amber-400/25 text-amber-200 border border-amber-300/40"
                    : "hover:bg-white/10 active:bg-white/15"
                }`}
                title={hideValues ? "Exibir valores (Valores estão ocultos)" : "Ocultar valores do balcão (Modo Privacidade)"}
                aria-label={hideValues ? "Exibir valores" : "Ocultar valores"}
              >
                {hideValues ? (
                  <EyeOff className="w-5 h-5 text-amber-300" />
                ) : (
                  <Eye className="w-5 h-5 text-slate-100" />
                )}
              </button>
              <button
                onClick={handleToggleThemeMode}
                className={`p-2 rounded-xl text-white transition flex items-center justify-center gap-1.5 ${
                  theme.mode !== "light"
                    ? "bg-amber-400/25 text-amber-200 border border-amber-300/40"
                    : "hover:bg-white/10 active:bg-white/15"
                }`}
                title={theme.mode === "light" ? "Mudar para Modo Black (Bancada)" : "Mudar para Modo Claro"}
              >
                {theme.mode === "light" ? (
                  <Moon className="w-5 h-5 text-amber-200" />
                ) : (
                  <Sun className="w-5 h-5 text-amber-300" />
                )}
                <span className="text-xs font-extrabold hidden xl:inline">
                  {theme.mode === "light" ? "MODO BLACK" : "MODO CLARO"}
                </span>
              </button>
              <button
                onClick={handleLogout}
                className="p-2 hover:bg-red-600/30 active:bg-red-600/40 rounded-xl text-red-100 transition flex items-center justify-center"
                title="Sair do Sistema"
              >
                <LogOut className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* 5-DAY PAYMENT EXPIRATION REMINDER BANNER ABOVE ACCOUNT */}
      {showExpirationReminder && (
        <div
          className={`no-print print:hidden border-b px-4 py-2.5 ${
            accountExpiration.daysRemaining === 0
              ? "bg-red-600 text-white border-red-700"
              : "bg-amber-400 text-slate-950 border-amber-500"
          }`}
        >
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-extrabold">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {accountExpiration.daysRemaining === 0
                  ? `AVISO DE PAGAMENTO: O acesso do sistema vence HOJE (${formatDateStrBR(accountExpiration.expiresDateStr)})! Realize o pagamento do PIX para evitar bloqueio.`
                  : accountExpiration.daysRemaining === 1
                    ? `AVISO DE PAGAMENTO: Falta apenas 1 dia para expirar o pagamento do sistema (Vencimento: ${formatDateStrBR(accountExpiration.expiresDateStr)}).`
                    : `AVISO DE VENCIMENTO: Faltam ${accountExpiration.daysRemaining} dias para expirar o pagamento do seu sistema (Vencimento: ${formatDateStrBR(accountExpiration.expiresDateStr)}).`}
              </span>
            </div>
            <span className="text-[11px] uppercase tracking-wider opacity-90 shrink-0">
              Conta: {currentUser.name}
            </span>
          </div>
        </div>
      )}

      {/* WORKSPACE AREA */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 relative">
        {/* Background Logo Watermark / Wallpaper */}
        {theme.logoUrl && theme.showLogoAsBackground !== false && (
          <div
            className="fixed inset-0 pointer-events-none flex items-center justify-center z-0 overflow-hidden"
            style={{
              opacity: typeof theme.backgroundLogoOpacity === "number" ? theme.backgroundLogoOpacity : 0.07,
            }}
            aria-hidden="true"
          >
            <img
              src={theme.logoUrl}
              alt="Plano de fundo logotipo"
              className="max-w-[480px] max-h-[480px] w-4/5 h-auto object-contain select-none filter contrast-125"
            />
          </div>
        )}

        <div className="relative z-10">
        {activeTab === "dashboard" && (
          <div className="space-y-6">
            {/* Realtime Stats Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div
                onClick={() => {
                  setAparelhosModalInitialTab("na_assistencia");
                  setIsAparelhosModalOpen(true);
                }}
                className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-3 cursor-pointer hover:border-amber-300 hover:shadow-md transition group"
                title="Clique para ver os aparelhos em manutenção na assistência"
                role="button"
                tabIndex={0}
              >
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 group-hover:bg-amber-500 group-hover:text-white transition flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide group-hover:text-amber-600 transition">
                    Na Assistência
                  </p>
                  <p className="text-xl font-black text-slate-800">{stats?.naAssistenciaCount ?? 0}</p>
                </div>
              </div>

              <div
                onClick={() => {
                  setAparelhosModalInitialTab("entrega");
                  setIsAparelhosModalOpen(true);
                }}
                className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-3 cursor-pointer hover:border-emerald-300 hover:shadow-md transition group"
                title="Clique para ver os aparelhos prontos para entrega"
                role="button"
                tabIndex={0}
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 group-hover:bg-emerald-500 group-hover:text-white transition flex items-center justify-center shrink-0">
                  <CheckCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide group-hover:text-emerald-600 transition">
                    Prontos / Entregas
                  </p>
                  <p className="text-xl font-black text-slate-800">{stats?.entregaCount ?? 0}</p>
                </div>
              </div>

              {/* Financial counters ONLY visible to admin */}
              {isAdmin ? (
                <>
                  <div
                    onClick={() => setIsFaturamentoModalOpen(true)}
                    className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-3 cursor-pointer hover:border-blue-300 hover:shadow-md transition group"
                    title="Clique para ver o detalhamento do que foi vendido e faturado hoje"
                    role="button"
                    tabIndex={0}
                  >
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide group-hover:text-blue-600 transition">
                        Faturamento Diário
                      </p>
                      <p className="text-lg font-black text-emerald-600 font-mono">
                        {hideValues ? "R$ ••••" : `R$ ${(stats?.financials?.totalCollected ?? 0).toFixed(2)}`}
                      </p>
                      {!hideValues && (stats?.financials?.totalCollected ?? 0) > 0 && (
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-medium truncate mt-0.5">
                          <span title="Vendas diretas no balcão">
                            Vendas: <strong className="text-slate-700">R$ {((stats?.financials?.directSalesTotal ?? 0)).toFixed(2)}</strong>
                          </span>
                          <span>•</span>
                          <span title="Ordens de Serviço finalizadas">
                            OS: <strong className="text-slate-700">R$ {((stats?.financials?.serviceOrdersTotal ?? 0)).toFixed(2)}</strong>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div
                    onClick={() => setIsExpensesModalOpen(true)}
                    className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm flex items-center gap-3 cursor-pointer hover:border-red-200 transition"
                    title="Clique para abrir o controle de despesas"
                    role="button"
                    tabIndex={0}
                  >
                    <div className="w-10 h-10 rounded-xl bg-red-50 text-red-500 flex items-center justify-center shrink-0">
                      <PlusCircle className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Despesas Diárias</p>
                      <p className="text-lg font-black text-red-600 font-mono">
                        {hideValues ? "R$ ••••" : `R$ ${(stats?.financials?.expenses ?? 0).toFixed(2)}`}
                      </p>
                    </div>
                  </div>
                </>
              ) : (
                <div className="col-span-2 bg-blue-50/50 border border-blue-100/50 p-4 rounded-2xl flex items-center gap-3">
                  <ShieldCheck className="w-5 h-5 text-[#1E88E5]" />
                  <p className="text-xs text-blue-900 font-medium">
                    Olá, <strong>{currentUser.name}</strong>! O seu nível de funcionário permite entrada de novos atendimentos, acompanhamento técnico e agendamentos. Valores consolidados ocultos.
                  </p>
                </div>
              )}
            </div>

            {/* BIG ACTION GRID */}
            <div>
              <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Atalhos de Acesso Rápido</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {/* ENTRADA (verde) */}
                <button
                  onClick={() => setActiveTab("entrada")}
                  className="p-5 bg-white border border-slate-100 hover:border-emerald-200 hover:bg-emerald-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <PlusCircle className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-emerald-800">ENTRADA</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Registrar novo celular</p>
                  </div>
                </button>

                {/* ATENDIMENTO (azul) */}
                <button
                  onClick={() => {
                    setAtendimentoFlowMode("atendimento");
                    setActiveTab("atendimento");
                  }}
                  className="p-5 bg-white border border-slate-100 hover:border-blue-200 hover:bg-blue-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-blue-100 text-[#1E88E5] rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <Hammer className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-blue-800">ATENDIMENTO</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Aparelhos na bancada</p>
                  </div>
                </button>

                {/* SAÍDA (vermelho) */}
                <button
                  onClick={() => {
                    setAtendimentoFlowMode("saida");
                    setActiveTab("atendimento");
                  }}
                  className="p-5 bg-white border border-slate-100 hover:border-red-200 hover:bg-red-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <ArrowRight className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-red-800">SAÍDA</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Finalizar & Entregar</p>
                  </div>
                </button>

                {/* VENDAS (índigo) */}
                <button
                  onClick={() => setActiveTab("vendas")}
                  className="p-5 bg-white border border-slate-100 hover:border-indigo-200 hover:bg-indigo-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-indigo-100 text-indigo-600 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <ShoppingBag className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-indigo-800">VENDAS</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Power bank, fones, carregadores...</p>
                  </div>
                </button>

                {/* CHECKLIST (roxo) */}
                <button
                  onClick={() => setActiveTab("checklist")}
                  className="p-5 bg-white border border-slate-100 hover:border-purple-200 hover:bg-purple-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group cursor-pointer"
                >
                  <div className="w-12 h-12 bg-purple-100 text-purple-600 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <ClipboardCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-purple-800">CHECKLIST</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Checklist de Entrada</p>
                  </div>
                </button>

                {/* ORÇAMENTO (azul escuro) */}
                <button
                  onClick={() => setActiveTab("entrada")} // Budgets are initialized as low status entry orders
                  className="p-5 bg-white border border-slate-100 hover:border-slate-300 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-slate-100 text-slate-800 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-slate-800">ORÇAMENTO</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Gerar Orçamento Rápido</p>
                  </div>
                </button>

                {/* CLIENTES (vermelho) */}
                <button
                  onClick={() => setActiveTab("clientes")}
                  className="p-5 bg-white border border-slate-100 hover:border-rose-200 hover:bg-rose-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <UserCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-rose-800">CLIENTES</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Cadastrar Clientes</p>
                  </div>
                </button>

                {/* REVISÃO PROGRAMADA (laranja) */}
                <button
                  onClick={() => setActiveTab("revisao")}
                  className="p-5 bg-white border border-slate-100 hover:border-orange-200 hover:bg-orange-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-orange-100 text-orange-600 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <Barcode className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-orange-800">REVISÃO</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Revisões Programadas</p>
                  </div>
                </button>

                {/* PÓS-VENDA & MARKETING (teal/emerald) */}
                <button
                  onClick={() => setActiveTab("feedback")}
                  className="p-5 bg-white border border-slate-100 hover:border-emerald-200 hover:bg-emerald-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group relative"
                >
                  {readyFeedbackCount > 0 && (
                    <span className="absolute top-3 right-3 px-2 py-0.5 bg-emerald-500 text-white font-black text-[10px] rounded-full shadow-sm animate-pulse">
                      {readyFeedbackCount} pronta{readyFeedbackCount > 1 ? "s" : ""}
                    </span>
                  )}
                  <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <MessageSquare className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-emerald-800">PÓS-VENDA</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Feedback via WhatsApp</p>
                  </div>
                </button>

                {/* REPOSIÇÃO & COMPRAS (índigo / azul escuro) */}
                <button
                  onClick={() => setActiveTab("reposicao")}
                  className="p-5 bg-white border border-slate-100 hover:border-indigo-200 hover:bg-indigo-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-indigo-100 text-indigo-700 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                    <ShoppingBag className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-indigo-900">REPOSIÇÃO</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Lista de Compras</p>
                  </div>
                </button>

                {/* ADMIN OR IMPRESSORA SELECTOR */}
                {isAdmin ? (
                  <button
                    onClick={() => setActiveTab("admin")}
                    className="p-5 bg-white border border-slate-100 hover:border-[#1E88E5] hover:bg-blue-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                  >
                    <div className="w-12 h-12 bg-blue-100 text-[#1E88E5] rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                      <ShieldAlert className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-extrabold text-sm text-blue-900">ADMIN</span>
                      <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Painel do Dono</p>
                    </div>
                  </button>
                ) : (
                  <button
                    onClick={() => setActiveTab("printer")}
                    className="p-5 bg-white border border-slate-100 hover:border-blue-200 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                  >
                    <div className="w-12 h-12 bg-slate-100 text-slate-600 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
                      <Printer className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-extrabold text-sm text-slate-700">IMPRESSORA</span>
                      <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Termica Bluetooth</p>
                    </div>
                  </button>
                )}

                {/* PERSONALIZAÇÃO (CORES & MODO BLACK) */}
                <button
                  onClick={() => setActiveTab("personalizacao")}
                  className="p-5 bg-white border border-slate-100 hover:border-amber-300 hover:bg-amber-50/10 rounded-2xl shadow-sm text-center flex flex-col items-center gap-3 transition group"
                >
                  <div className="w-12 h-12 bg-slate-900 text-amber-300 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200 shadow-xs">
                    <Palette className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-slate-800">PERSONALIZAÇÃO</span>
                    <p className="text-[10px] text-slate-500 font-semibold mt-0.5">Logo, Fundo & Cores</p>
                  </div>
                </button>

                {/* ADMINISTRADOR SUPREMO (EXCLUSIVO DO DONO DO SISTEMA) */}
                {isSuperAdmin && (
                  <button
                    onClick={() => setActiveTab("super_admin")}
                    className="p-5 bg-gradient-to-br from-slate-900 to-slate-800 border border-amber-400/50 hover:border-amber-400 rounded-2xl shadow-md text-center flex flex-col items-center gap-3 transition group cursor-pointer"
                  >
                    <div className="w-12 h-12 bg-amber-400 text-slate-950 rounded-2xl flex items-center justify-center group-hover:scale-105 transition-transform duration-200 shadow-sm">
                      <Crown className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-extrabold text-sm text-amber-300">ADMIN SUPREMO</span>
                      <p className="text-[10px] text-slate-300 font-semibold mt-0.5">Ativar Contas & Tempo</p>
                    </div>
                  </button>
                )}
              </div>
            </div>

            {/* Quick Helper Cards */}
            <div className="p-4 bg-[#1E88E5]/5 border border-blue-100/50 rounded-2xl flex items-start gap-3">
              <HelpCircle className="w-5 h-5 text-[#1E88E5] shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-bold text-slate-800">Precisa de ajuda ou deseja parear sua impressora?</p>
                <p className="text-slate-600 mt-1">
                  Acesse as configurações de impressora clicando no ícone do cabeçalho ou no botão correspondente para testar bobinas térmicas de 58mm via Web Bluetooth.
                </p>
                <button
                  onClick={() => setActiveTab("printer")}
                  className="text-[#1E88E5] font-bold mt-2 hover:underline inline-block"
                >
                  Ir para configuração de impressora &rarr;
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ENTRADA FORM TABS */}
        {activeTab === "entrada" && (
          <Entrada
            onBack={() => setActiveTab("dashboard")}
            onSaveSuccess={(receipt, phone, clientName) => {
              if (receipt) {
                triggerReceiptPreview("Recibo de Entrada OS", receipt, phone, clientName);
              } else {
                alert("Ordem de serviço registrada com sucesso!");
              }
              setActiveTab("dashboard");
            }}
          />
        )}

        {/* ATENDIMENTOS EM ANDAMENTO */}
        {activeTab === "atendimento" && (
          <AtendimentosAndamento
            onBack={() => setActiveTab("dashboard")}
            flowMode={atendimentoFlowMode}
            onSelectAtendimento={(a) => {
              setSelectedAtendimento(a);
              setActiveTab("saida");
            }}
          />
        )}

        {/* SAIDA DETAILS */}
        {activeTab === "saida" && selectedAtendimento && (
          <Saida
            atendimento={selectedAtendimento}
            flowMode={atendimentoFlowMode}
            onBack={() => setActiveTab("atendimento")}
            onUpdateAtendimento={(updated) => {
              setSelectedAtendimento(updated);
              fetchStats();
            }}
            onGoToPayment={(at, notes) => {
              setSelectedAtendimento(at);
              setTempNotesFin(notes);
              setActiveTab("pagamento");
            }}
            onPrintIntakeReceipt={(at, hideValues, client?: any) => {
              const recStr = `${hideValues ? "2A VIA RECIBO ENTRADA (SEM VALOR)" : "2A VIA RECIBO ENTRADA"}
CONTROLE: ${at.controlNumber}
DATA: ${new Date(at.entryDate).toLocaleString("pt-BR")}
CLIENTE: ${client ? client.name : "Consumidor Final"}
FONE: ${client ? client.phone : ""}
${client?.cnpj ? `CNPJ: ${client.cnpj}` : (client?.cpf ? `CPF: ${client.cpf}` : "")}
------------------------
EQUIPAMENTO:
${at.item} ${at.brand} ${at.model}
${at.imei ? `IMEI: ${at.imei}` : ""}
${at.numeroSerie ? `SÉRIE: ${at.numeroSerie}` : ""}
------------------------
DEFEITO: ${at.defeito || "Não informado"}
ESTADO / OBS: ${at.observations || "Nenhuma"}
------------------------
SERVICOS ESTIMADOS:
${(at.services || []).map(s => hideValues ? `- ${s.name}` : `- ${s.name}: R$ ${s.price.toFixed(2)}`).join("\n")}
${at.products && (at.products || []).length > 0 ? `PECAS:\n${(at.products || []).map(p => `- ${p.name} (x${p.quantity})${hideValues ? "" : `: R$ ${(p.price * p.quantity).toFixed(2)}`}`).join("\n")}` : ""}
------------------------
${hideValues ? "" : `TOTAL ESTIMADO: R$ ${at.totalAmount.toFixed(2)}\n------------------------`}
ASSINATURA DO CLIENTE:

________________________
TERMO: Autorizo o diagnóstico.`;
              triggerReceiptPreview(
                hideValues ? "Reimpressão OS Sem Valor" : "Reimpressão OS Entrada",
                recStr,
                client ? client.phone : "",
                client ? client.name : ""
              );
            }}
          />
        )}

        {/* PAGAMENTO */}
        {activeTab === "pagamento" && selectedAtendimento && (
          <PagamentoScreen
            atendimento={selectedAtendimento}
            notesFin={tempNotesFin}
            onBack={() => setActiveTab("saida")}
            onPaymentSuccess={(receipt, phone, clientName) => {
              if (receipt) {
                triggerReceiptPreview("Recibo de Saída / Garantia", receipt, phone, clientName);
              } else {
                alert("Pagamento processado e OS finalizada!");
              }
              setSelectedAtendimento(null);
              setTempNotesFin("");
              setActiveTab("dashboard");
            }}
          />
        )}

        {/* CHECKLIST DE ENTRADA & AVARIAS */}
        {(activeTab === "checklist" || activeTab === "agendar") && (
          <ChecklistScreen
            onBack={() => setActiveTab("dashboard")}
            onNavigateToEntrada={(draftData) => {
              setActiveTab("entrada");
            }}
            companyName={theme.companyName || currentUser?.companyName || "ASSISTÊNCIA TÉCNICA ESPECIALIZADA"}
            companyPhone={currentUser?.phone || ""}
            companyCnpj=""
          />
        )}

        {/* REVISÃO PROGRAMADA */}
        {activeTab === "revisao" && (
          <Agendamentos onBack={() => setActiveTab("dashboard")} />
        )}

        {/* CLIENTES CATALOG */}
        {activeTab === "clientes" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 bg-white p-4 rounded-xl border border-slate-100 shadow-sm">
              <button onClick={() => setActiveTab("dashboard")} className="p-1.5 hover:bg-slate-50 rounded-lg text-slate-500">
                &larr; Voltar
              </button>
              <h2 className="text-base font-bold text-slate-800">Diretório de Clientes</h2>
            </div>
            <Clientes onPrintReceipt={triggerReceiptPreview} />
          </div>
        )}

        {/* CONFIGURAR IMPRESSORA */}
        {activeTab === "printer" && (
          <PrinterConfig onBack={() => setActiveTab("dashboard")} />
        )}

        {/* ADMIN MANAGEMENT */}
        {activeTab === "admin" && isAdmin && (
          <AdminPanel
            onBack={() => setActiveTab("dashboard")}
            onPrintReceipt={(content) => triggerReceiptPreview("Cupom de Relatório", content)}
            onDataChange={fetchStats}
            currentTheme={theme}
            onThemeChange={handleThemeChange}
            currentUser={currentUser}
          />
        )}

        {/* SUPER ADMIN PANEL (EXCLUSIVE TO SYSTEM OWNER) */}
        {activeTab === "super_admin" && isSuperAdmin && (
          <SuperAdminPanel onBack={() => setActiveTab("dashboard")} />
        )}

        {/* PERSONALIZAÇÃO DE CORES & MODO BLACK */}
        {activeTab === "personalizacao" && (
          <Personalizacao
            currentTheme={theme}
            onThemeChange={handleThemeChange}
            onBack={() => setActiveTab("dashboard")}
          />
        )}

        {/* DIRECT PRODUCT SALES */}
        {activeTab === "vendas" && (
          <Vendas
            onBack={() => setActiveTab("dashboard")}
            onSaleSuccess={(receipt, phone, clientName) => {
              triggerReceiptPreview("Recibo de Venda", receipt, phone, clientName);
              setActiveTab("dashboard");
            }}
          />
        )}

        {/* FEEDBACK & CUSTOMER RELATIONSHIP MANAGEMENT */}
        {activeTab === "feedback" && (
          <FeedbackAutomation onBack={() => setActiveTab("dashboard")} />
        )}

        {/* LISTA DE REPOSIÇÃO E COMPRAS AUTOMATIZADA */}
        {activeTab === "reposicao" && (
          <ListaReposicao
            initialView="sold"
            onBack={() => setActiveTab("dashboard")}
            onPrintReceipt={(content) => triggerReceiptPreview("Lista de Reposição", content)}
          />
        )}
        </div>
      </main>

      {/* FOOTER METADATA */}
      <footer className="bg-white border-t border-slate-100 py-4 text-center text-[10px] text-slate-400 font-sans mt-10">
        <p>Minha Assistência.Tech v1.2.0 • Sistema Completo para Celulares e Eletrônicos</p>
        <p className="mt-1 text-slate-300">Terminal de Vendas Conectado • Cloud Sync Ativo</p>
      </footer>

      {/* COMPACT FLOATING RECEIPTS DIALOG */}
      <ReceiptModal
        isOpen={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        title={receiptTitle}
        content={receiptContent}
        phone={receiptPhone}
        clientName={receiptClientName}
      />

      {/* DETAILED DAILY REVENUE MODAL */}
      <FaturamentoDetalhadoModal
        isOpen={isFaturamentoModalOpen}
        onClose={() => setIsFaturamentoModalOpen(false)}
        onPrintReceipt={(title, content) => triggerReceiptPreview(title, content)}
        onNavigateToAdminReports={() => {
          setIsFaturamentoModalOpen(false);
          setActiveTab("admin");
        }}
      />

      {/* EXPENSES & CASH OUTFLOW MODAL */}
      <ExpensesModal
        isOpen={isExpensesModalOpen}
        onClose={() => setIsExpensesModalOpen(false)}
        onExpenseSaved={fetchStats}
        initialTodayTotal={stats?.financials?.expenses ?? 0}
      />

      {/* MODAL DE APARELHOS NA ASSISTÊNCIA OU PRONTOS PARA ENTREGA */}
      <AparelhosStatusModal
        isOpen={isAparelhosModalOpen}
        onClose={() => setIsAparelhosModalOpen(false)}
        initialTab={aparelhosModalInitialTab}
        onSelectAtendimento={(a, mode) => {
          setIsAparelhosModalOpen(false);
          setSelectedAtendimento(a);
          setAtendimentoFlowMode(mode);
          setActiveTab("saida");
        }}
        onNewEntrada={() => {
          setIsAparelhosModalOpen(false);
          setActiveTab("entrada");
        }}
        onOpenFullAtendimentoScreen={(mode) => {
          setIsAparelhosModalOpen(false);
          setAtendimentoFlowMode(mode);
          setActiveTab("atendimento");
        }}
      />
    </div>
  );
}
