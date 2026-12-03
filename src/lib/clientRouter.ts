import { 
  collection, 
  doc, 
  getDoc, 
  getDocs, 
  setDoc, 
  deleteDoc, 
  query, 
  where, 
  limit 
} from "firebase/firestore";
import { db, auth } from "./firebase";
import { getAuthUser } from "./authSession";
import firebaseConfig from "../../firebase-applet-config.json";
import {
  getTodayBrazilDateStr,
  extractCalendarDateStr,
  addDaysToDateStr,
  addMonthsSameDay,
  dateStrToBrazilEndOfDayIso,
  dateStrToNoonUtcIso,
  diffCalendarDays,
  getDaysRemainingFromExpiration,
  formatDateStrBR,
  parseCurrencyInput
} from "./dateUtils";

function convertFromFirestore(obj: any): any {
  if (obj === null || obj === undefined) return obj;
  
  if (obj && typeof obj.toDate === "function") {
    return obj.toDate().toISOString();
  }
  
  if (Array.isArray(obj)) {
    return obj.map(item => convertFromFirestore(item));
  }
  
  if (typeof obj === "object") {
    if (obj._seconds !== undefined && obj._nanoseconds !== undefined) {
      return new Date(obj._seconds * 1000).toISOString();
    }
    if (obj.seconds !== undefined && obj.nanoseconds !== undefined) {
      return new Date(obj.seconds * 1000).toISOString();
    }
    const result: any = {};
    for (const key of Object.keys(obj)) {
      result[key] = convertFromFirestore(obj[key]);
    }
    return result;
  }
  
  return obj;
}

function getDocData(docSnap: any): any {
  if (!docSnap || !docSnap.exists()) return null;
  return {
    id: docSnap.id,
    ...convertFromFirestore(docSnap.data())
  };
}

function getDocsData(snap: any): any[] {
  if (!snap || !snap.docs) return [];
  return snap.docs.map((d: any) => ({
    id: d.id,
    ...convertFromFirestore(d.data())
  }));
}

function cleanForFirestore(obj: any): any {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) {
    return obj
      .filter(item => item !== undefined)
      .map(item => cleanForFirestore(item));
  }
  if (typeof obj === "object" && !(obj instanceof Date)) {
    const result: any = {};
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val !== undefined) {
        result[key] = cleanForFirestore(val);
      }
    }
    return result;
  }
  return obj;
}

async function safeSetDoc(docRef: any, data: any, options?: any) {
  const cleaned = cleanForFirestore(data);
  return options ? setDoc(docRef, cleaned, options) : setDoc(docRef, cleaned);
}

export async function handleClientRoute(url: string, init?: RequestInit): Promise<Response> {
  try {
    const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "http://localhost";
    const urlObj = new URL(url, origin);
    const path = urlObj.pathname;
    const method = init?.method?.toUpperCase() || "GET";
    
    let body: any = {};
    if (init?.body && typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch (e) {
        console.warn("Could not parse request body in client router:", e);
      }
    }

    // SUPER ADMIN & AUTH CLIENT ROUTER HANDLERS
    const DEFAULT_COMPANY_ID = "comp-principal";
    const SUPER_ADMIN_EMAILS = new Set(["michel.lima20000@gmail.com"]);
    const LEGACY_MASTER_EMAILS = new Set([
      "michel.lima20000@gmail.com",
      "admin@minhaassistencia.com"
    ]);
    const LTEC_SHARED_STORE_EMAILS = new Set([
      "concertos.ltec@gmail.com",
      "conserto.itec@gmail.com",
      "likaos.tomas@gmail.com"
    ]);

    function isSuperAdminEmail(email?: string | null): boolean {
      return SUPER_ADMIN_EMAILS.has(String(email || "").trim().toLowerCase());
    }

    function isProtectedSuperAdminUser(u: any): boolean {
      const targetEmail = String(u?.email || "").trim().toLowerCase();
      return (
        isSuperAdminEmail(targetEmail) ||
        targetEmail === "admin@minhaassistencia.com" ||
        u?.id === "u-1" ||
        u?.id === "u-admin-master"
      );
    }

    function getCurrentSessionUserClient(): any {
      const memUser = getAuthUser();
      if (memUser) return memUser;
      try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem("user_session") : null;
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      const fbUser = auth.currentUser;
      if (fbUser) {
        return {
          id: fbUser.uid,
          email: fbUser.email,
          name: fbUser.displayName
        };
      }
      return null;
    }

    function resolveEffectiveCompanyId(docData: any): string {
      if (docData && typeof docData.companyId === "string" && docData.companyId.trim()) {
        return docData.companyId.trim();
      }
      return DEFAULT_COMPANY_ID;
    }

    function resolveUserCompanyId(userData: any): string {
      if (!userData) return DEFAULT_COMPANY_ID;
      const emailLower = String(userData.email || "").trim().toLowerCase();
      const explicitCompanyId = typeof userData.companyId === "string" ? userData.companyId.trim() : "";
      if (explicitCompanyId) return explicitCompanyId;
      if (
        isSuperAdminEmail(emailLower) ||
        LEGACY_MASTER_EMAILS.has(emailLower) ||
        LTEC_SHARED_STORE_EMAILS.has(emailLower) ||
        userData.id === "u-1" ||
        userData.id === "u-admin-master"
      ) {
        return DEFAULT_COMPANY_ID;
      }
      if (userData.role === "admin" && userData.id) {
        return `comp-legacy-${userData.id}`;
      }
      return DEFAULT_COMPANY_ID;
    }

    function getConfigDocId(baseKey: string, companyId: string): string {
      return companyId === DEFAULT_COMPANY_ID ? baseKey : `${baseKey}__${companyId}`;
    }

    function sanitizeUser(
      u: any,
      extra?: { expiresAt?: string | null; expiresDate?: string | null; daysRemaining?: number | null }
    ): any {
      if (!u) return u;
      const { password: _p, passwordHash: _ph, ...clean } = u;
      const emailLower = String(u.email || "").trim().toLowerCase();
      const expiresAtVal = extra?.expiresAt !== undefined ? extra.expiresAt : (u.expiresAt ?? null);
      const expiresDateVal =
        extra?.expiresDate !== undefined
          ? extra.expiresDate
          : (u.expiresDate || extractCalendarDateStr(expiresAtVal));
      const daysRemVal =
        extra?.daysRemaining !== undefined
          ? extra.daysRemaining
          : (expiresDateVal ? getDaysRemainingFromExpiration(expiresAtVal, expiresDateVal).daysRemaining : null);

      return {
        ...clean,
        companyId: resolveUserCompanyId(u),
        isSuperAdmin: isSuperAdminEmail(emailLower),
        ...(extra?.expiresAt !== undefined ? { expiresAt: expiresAtVal } : {}),
        ...(expiresDateVal ? { expiresDate: expiresDateVal } : {}),
        ...(daysRemVal !== null && daysRemVal !== undefined ? { daysRemaining: daysRemVal } : {})
      };
    }

    function evaluateUserAccess(
      userData: any,
      companyData?: any,
      ownerAdminData?: any
    ): {
      allowed: boolean;
      pendingApproval?: boolean;
      expired?: boolean;
      message?: string;
      expiresAt?: string | null;
      expiresDate?: string | null;
      daysRemaining?: number | null;
    } {
      const emailLower = String(userData?.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower) || LEGACY_MASTER_EMAILS.has(emailLower)) {
        return { allowed: true, expiresAt: null, expiresDate: null, daysRemaining: null };
      }

      const uStatus = String(userData?.status || "").toLowerCase();
      const cStatus = String(companyData?.status || "").toLowerCase();
      const oStatus = String(ownerAdminData?.status || "").toLowerCase();

      if (
        uStatus === "inactive" ||
        uStatus === "inativo" ||
        uStatus === "bloqueado" ||
        cStatus === "bloqueado" ||
        cStatus === "suspended" ||
        oStatus === "bloqueado" ||
        oStatus === "inactive" ||
        oStatus === "inativo"
      ) {
        return {
          allowed: false,
          message: "Sua conta está desativada ou bloqueada pelo Administrador Principal."
        };
      }

      if (uStatus === "pendente" || cStatus === "pendente" || oStatus === "pendente") {
        return {
          allowed: false,
          pendingApproval: true,
          message: "Conta registrada! Aguardando liberação e ativação pelo Administrador Principal após pagamento."
        };
      }

      const effectiveExpiresAt = userData?.expiresAt || companyData?.expiresAt || ownerAdminData?.expiresAt || null;
      const effectiveExpiresDate =
        userData?.expiresDate ||
        companyData?.expiresDate ||
        ownerAdminData?.expiresDate ||
        extractCalendarDateStr(effectiveExpiresAt);

      if (effectiveExpiresDate || effectiveExpiresAt) {
        const { daysRemaining, isExpired, expiresDateStr } = getDaysRemainingFromExpiration(
          effectiveExpiresAt,
          effectiveExpiresDate
        );
        if (isExpired) {
          return {
            allowed: false,
            expired: true,
            expiresAt: effectiveExpiresAt,
            expiresDate: expiresDateStr,
            daysRemaining,
            message: "Seu tempo de acesso expirou! Realize o pagamento e solicite a renovação ao Administrador Principal."
          };
        }
        return {
          allowed: true,
          expiresAt: effectiveExpiresAt,
          expiresDate: expiresDateStr,
          daysRemaining
        };
      }

      return { allowed: true, expiresAt: null, expiresDate: null, daysRemaining: null };
    }

    async function findUserByEmailClient(emailLower: string): Promise<any | null> {
      const usersSnap = await getDocs(collection(db, "users"));
      const list = getDocsData(usersSnap);
      return list.find((u: any) => String(u.email || "").trim().toLowerCase() === emailLower) || null;
    }

    if (path === "/api/super-admin/billing-config" && method === "GET") {
      const configDoc = await getDoc(doc(db, "config", "super_admin_billing"));
      let billingConfig = configDoc.exists() ? convertFromFirestore(configDoc.data()) : null;
      if (!billingConfig) {
        billingConfig = {
          pixKey: "michel.lima20000@gmail.com",
          pixKeyType: "email",
          receiverName: "Michel Lima",
          receiverCity: "SAO PAULO",
          defaultMonthlyAmount: 59.90,
          reminderDays: 5,
          whatsapp: "11999999999",
          instructions: "Realize o PIX e envie o comprovante para ativar sua conta por 30 dias.",
          updatedAt: new Date().toISOString()
        };
      }
      return new Response(JSON.stringify({ config: billingConfig }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path === "/api/super-admin/billing-config" && method === "PUT") {
      const configDoc = await getDoc(doc(db, "config", "super_admin_billing"));
      const current = configDoc.exists() ? configDoc.data() : {
        pixKey: "michel.lima20000@gmail.com",
        pixKeyType: "email",
        receiverName: "Michel Lima",
        receiverCity: "SAO PAULO",
        defaultMonthlyAmount: 59.90,
        reminderDays: 5,
        whatsapp: "",
        instructions: ""
      };
      const parsedDefault = parseCurrencyInput(body?.defaultMonthlyAmount);
      const updated = {
        pixKey: String(body?.pixKey ?? current.pixKey).trim(),
        pixKeyType: body?.pixKeyType || current.pixKeyType || "email",
        receiverName: String(body?.receiverName ?? current.receiverName).trim() || "Michel Lima",
        receiverCity: String(body?.receiverCity ?? current.receiverCity).trim() || "SAO PAULO",
        defaultMonthlyAmount: parsedDefault !== null && parsedDefault > 0 ? parsedDefault : current.defaultMonthlyAmount,
        reminderDays: Math.max(1, Math.min(30, Math.round(Number(body?.reminderDays ?? current.reminderDays) || 5))),
        whatsapp: String(body?.whatsapp ?? current.whatsapp ?? "").trim(),
        instructions: String(body?.instructions ?? current.instructions ?? "").trim(),
        updatedAt: new Date().toISOString()
      };
      await safeSetDoc(doc(db, "config", "super_admin_billing"), updated);
      return new Response(JSON.stringify({ success: true, config: updated, message: "Configuração de PIX salva com sucesso!" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path === "/api/super-admin/accounts" && method === "GET") {
      const [usersSnap, companiesSnap, atendimentosSnap, clientesSnap] = await Promise.all([
        getDocs(collection(db, "users")),
        getDocs(collection(db, "companies")).catch(() => null),
        getDocs(collection(db, "atendimentos")).catch(() => null),
        getDocs(collection(db, "clientes")).catch(() => null)
      ]);
      const allUsers = getDocsData(usersSnap);
      const allCompanies = companiesSnap ? getDocsData(companiesSnap) : [];
      const allAtendimentos = atendimentosSnap ? getDocsData(atendimentosSnap) : [];
      const allClientes = clientesSnap ? getDocsData(clientesSnap) : [];

      const companyMap = new Map<string, any>();
      allCompanies.forEach(c => companyMap.set(c.id, c));

      const osCountMap = new Map<string, number>();
      allAtendimentos.forEach(a => {
        const cid = resolveEffectiveCompanyId(a);
        osCountMap.set(cid, (osCountMap.get(cid) || 0) + 1);
      });

      const cliCountMap = new Map<string, number>();
      allClientes.forEach(c => {
        const cid = resolveEffectiveCompanyId(c);
        cliCountMap.set(cid, (cliCountMap.get(cid) || 0) + 1);
      });

      const storeGroups = new Map<string, { admins: any[]; employees: any[]; company: any | null }>();
      allUsers.forEach(u => {
        const cid = resolveUserCompanyId(u);
        if (!storeGroups.has(cid)) {
          storeGroups.set(cid, { admins: [], employees: [], company: companyMap.get(cid) || null });
        }
        const grp = storeGroups.get(cid)!;
        const cleanU = sanitizeUser(u);
        if (u.role === "admin" || isSuperAdminEmail(u.email) || LEGACY_MASTER_EMAILS.has(String(u.email || "").toLowerCase())) {
          grp.admins.push(cleanU);
        } else {
          grp.employees.push(cleanU);
        }
      });

      const accounts: any[] = [];
      storeGroups.forEach((grp, cid) => {
        grp.admins.sort((a, b) => {
          const aSup = isSuperAdminEmail(a.email) ? 1 : 0;
          const bSup = isSuperAdminEmail(b.email) ? 1 : 0;
          if (aSup !== bSup) return bSup - aSup;
          return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
        });

        const uniqueAdmins = Array.from(
          new Map(grp.admins.map(a => [String(a.email || a.id).trim().toLowerCase(), a])).values()
        );
        const owners = uniqueAdmins.length > 0 ? uniqueAdmins : (grp.employees[0] ? [grp.employees[0]] : []);
        const adminIdSet = new Set(uniqueAdmins.map(a => a.id));

        owners.forEach((owner, idx) => {
          const comp = cid !== DEFAULT_COMPANY_ID ? grp.company : null;
          const masterComp = cid === DEFAULT_COMPANY_ID ? grp.company : null;
          const emailLower = String(owner.email || "").trim().toLowerCase();
          const isMasterStore = isSuperAdminEmail(emailLower);

          const rawStatus = String(owner.status || comp?.status || "ativo").toLowerCase();
          const normalizedStatus = isMasterStore
            ? "ativo"
            : (rawStatus === "bloqueado" || rawStatus === "inactive" || rawStatus === "inativo" || rawStatus === "suspended")
              ? "bloqueado"
              : rawStatus === "pendente"
                ? "pendente"
                : "ativo";

          const expiresAt = isMasterStore ? null : (owner.expiresAt || comp?.expiresAt || null);
          const rawExpiresDate = isMasterStore ? null : (owner.expiresDate || comp?.expiresDate || null);
          const { daysRemaining, isExpired, expiresDateStr } = expiresAt || rawExpiresDate
            ? getDaysRemainingFromExpiration(expiresAt, rawExpiresDate)
            : { daysRemaining: null, isExpired: false, expiresDateStr: null };

          const lastPayAmount = owner.lastPaymentAmount ?? comp?.lastPaymentAmount ?? null;
          const historyList = Array.isArray(owner.paymentHistory)
            ? owner.paymentHistory
            : Array.isArray(comp?.paymentHistory)
              ? comp.paymentHistory
              : [];
          const totalPaidVal =
            owner.totalPaid ??
            comp?.totalPaid ??
            (historyList.length > 0
              ? historyList.reduce((acc: number, item: any) => acc + (Number(item.amount) || 0), 0)
              : (lastPayAmount !== null && lastPayAmount !== undefined ? Number(lastPayAmount) : 0));

          const lastPayDateRaw = owner.lastPaymentDate || comp?.lastPaymentDate || null;
          const lastPayDateStr =
            owner.lastPaymentDateStr ||
            comp?.lastPaymentDateStr ||
            extractCalendarDateStr(lastPayDateRaw);
          const monthlyAmountVal =
            owner.monthlyAmount ?? comp?.monthlyAmount ?? lastPayAmount ?? null;

          const ownerEmployees = uniqueAdmins.length <= 1
            ? grp.employees
            : grp.employees.filter(e =>
                e.createdBy === owner.id ||
                (idx === 0 && (!e.createdBy || !adminIdSet.has(e.createdBy)))
              );

          accounts.push({
            userId: owner.id,
            companyId: cid,
            companyName: isMasterStore
              ? (masterComp?.name || owner.companyName || "Minha Assistência Principal")
              : (owner.companyName || comp?.name || `Assistência de ${owner.name}`),
            ownerName: owner.name || emailLower.split("@")[0],
            ownerEmail: emailLower,
            phone: owner.phone || comp?.phone || "",
            isMasterStore,
            status: normalizedStatus,
            expiresAt,
            expiresDate: expiresDateStr,
            isExpired,
            daysRemaining,
            daysPaid: owner.daysPaid || comp?.daysPaid || null,
            lastPaymentDate: lastPayDateRaw,
            lastPaymentDateStr: lastPayDateStr,
            lastPaymentAmount: lastPayAmount,
            monthlyAmount: monthlyAmountVal !== null && monthlyAmountVal !== undefined ? Number(monthlyAmountVal) : null,
            totalPaid: Math.round((Number(totalPaidVal) || 0) * 100) / 100,
            paymentHistory: historyList,
            paymentNotice: owner.paymentNotice || comp?.paymentNotice || null,
            paymentNotes: owner.paymentNotes || comp?.paymentNotes || "",
            activatedAt: owner.activatedAt || comp?.activatedAt || null,
            createdAt: owner.createdAt || comp?.createdAt || null,
            employees: ownerEmployees,
            employeesCount: ownerEmployees.length,
            ordersCount: osCountMap.get(cid) || 0,
            clientsCount: cliCountMap.get(cid) || 0
          });
        });
      });

      accounts.sort((a, b) => {
        if (a.isMasterStore && !b.isMasterStore) return -1;
        if (!a.isMasterStore && b.isMasterStore) return 1;
        if (a.status === "pendente" && b.status !== "pendente") return -1;
        if (a.status !== "pendente" && b.status === "pendente") return 1;
        return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
      });

      return new Response(JSON.stringify({ accounts }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path.match(/^\/api\/super-admin\/accounts\/[^/]+\/activate$/) && method === "POST") {
      const parts = path.split("/");
      const userId = parts[4];
      const userSnap = await getDoc(doc(db, "users", userId));
      if (!userSnap.exists()) {
        return new Response(JSON.stringify({ error: "Conta não encontrada." }), { status: 404, headers: { "Content-Type": "application/json" } });
      }
      const existingUser: any = { id: userSnap.id, ...(userSnap.data() as any) };
      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower)) {
        return new Response(JSON.stringify({ error: "A conta do Administrador Supremo já tem acesso vitalício permanente." }), { status: 400, headers: { "Content-Type": "application/json" } });
      }

      const {
        mode = "monthly",
        months = 1,
        days = 30,
        expiresAt: customExpiresAt,
        paymentDate,
        paymentAmount,
        monthlyAmount,
        paymentNotes,
        recordPayment = true
      } = body || {};

      const now = new Date();
      const nowIso = now.toISOString();
      const todayBr = getTodayBrazilDateStr(now);
      const companyId = resolveUserCompanyId(existingUser);
      const isSharedPrincipal = companyId === DEFAULT_COMPANY_ID;
      const compSnap = !isSharedPrincipal ? await getDoc(doc(db, "companies", companyId)) : null;
      const existingCompany = compSnap?.exists() ? compSnap.data() : null;

      const payDateStr = extractCalendarDateStr(paymentDate) || todayBr;
      const paymentDateIso = dateStrToNoonUtcIso(payDateStr);

      let nextExpiresDate: string | null = null;
      let nextExpiresAt: string | null = null;
      let daysPaidNum: number | null = null;

      if (mode === "lifetime") {
        nextExpiresDate = null;
        nextExpiresAt = null;
      } else if (mode === "date" && customExpiresAt) {
        const targetDateStr = extractCalendarDateStr(String(customExpiresAt));
        if (!targetDateStr) {
          return new Response(JSON.stringify({ error: "Data de vencimento inválida." }), { status: 400, headers: { "Content-Type": "application/json" } });
        }
        nextExpiresDate = targetDateStr;
        nextExpiresAt = dateStrToBrazilEndOfDayIso(targetDateStr);
        daysPaidNum = Math.max(0, diffCalendarDays(payDateStr, targetDateStr));
      } else if (mode === "monthly") {
        const numMonths = Math.max(1, Math.min(60, Math.round(Number(months) || 1)));
        nextExpiresDate = addMonthsSameDay(payDateStr, numMonths);
        nextExpiresAt = dateStrToBrazilEndOfDayIso(nextExpiresDate);
        daysPaidNum = Math.max(1, diffCalendarDays(payDateStr, nextExpiresDate));
      } else {
        const numDays = Math.max(1, Math.min(3650, Math.round(Number(days) || 30)));
        daysPaidNum = numDays;
        nextExpiresDate = addDaysToDateStr(payDateStr, numDays);
        nextExpiresAt = dateStrToBrazilEndOfDayIso(nextExpiresDate);
      }

      const parsedAmount = parseCurrencyInput(paymentAmount);
      const parsedMonthly = parseCurrencyInput(monthlyAmount);
      const prevLastAmount = existingUser.lastPaymentAmount ?? existingCompany?.lastPaymentAmount ?? null;
      const amountVal = parsedAmount !== null ? parsedAmount : prevLastAmount;
      const nextMonthlyAmount =
        parsedMonthly !== null && parsedMonthly > 0
          ? parsedMonthly
          : (existingUser.monthlyAmount ?? existingCompany?.monthlyAmount ?? (amountVal !== null && Number(amountVal) > 0 ? Number(amountVal) : null));

      const existingHistory: any[] = Array.isArray(existingUser.paymentHistory)
        ? [...existingUser.paymentHistory]
        : Array.isArray(existingCompany?.paymentHistory)
          ? [...existingCompany.paymentHistory]
          : [];

      const prevTotalPaid =
        existingUser.totalPaid ??
        existingCompany?.totalPaid ??
        (prevLastAmount !== null && prevLastAmount !== undefined ? Number(prevLastAmount) : 0);

      const notesVal = paymentNotes !== undefined ? String(paymentNotes).trim() : (existingUser.paymentNotes || existingCompany?.paymentNotes || "");

      let nextTotalPaid = Number(prevTotalPaid) || 0;
      if (parsedAmount !== null && parsedAmount > 0 && recordPayment !== false) {
        existingHistory.unshift({
          date: paymentDateIso,
          dateStr: payDateStr,
          amount: parsedAmount,
          days: daysPaidNum,
          expiresDate: nextExpiresDate,
          notes: notesVal,
          recordedBy: "SuperAdmin"
        });
        nextTotalPaid = Math.round((nextTotalPaid + parsedAmount) * 100) / 100;
      }

      const userUpdates = {
        ...existingUser,
        companyId,
        status: "ativo",
        expiresAt: nextExpiresAt,
        expiresDate: nextExpiresDate,
        daysPaid: daysPaidNum,
        lastPaymentDate: paymentDateIso,
        lastPaymentDateStr: payDateStr,
        lastPaymentAmount: amountVal,
        monthlyAmount: nextMonthlyAmount,
        totalPaid: Math.round(nextTotalPaid * 100) / 100,
        paymentHistory: existingHistory.slice(0, 50),
        paymentNotice: null,
        paymentNotes: notesVal,
        activatedAt: existingUser.activatedAt || nowIso,
        updatedAt: nowIso
      };
      await safeSetDoc(doc(db, "users", userId), userUpdates);

      if (!isSharedPrincipal) {
        const storeName = existingCompany?.name || existingUser.companyName || `Assistência de ${existingUser.name || emailLower}`;
        const companyUpdates = {
          ...(existingCompany || {}),
          id: companyId,
          name: storeName,
          ownerId: userId,
          ownerName: existingUser.name || emailLower.split("@")[0],
          ownerEmail: emailLower,
          status: "active",
          expiresAt: nextExpiresAt,
          expiresDate: nextExpiresDate,
          daysPaid: daysPaidNum,
          lastPaymentDate: paymentDateIso,
          lastPaymentDateStr: payDateStr,
          lastPaymentAmount: amountVal,
          monthlyAmount: nextMonthlyAmount,
          totalPaid: Math.round(nextTotalPaid * 100) / 100,
          paymentHistory: existingHistory.slice(0, 50),
          paymentNotice: null,
          paymentNotes: notesVal,
          activatedAt: existingCompany?.activatedAt || nowIso,
          createdAt: existingCompany?.createdAt || existingUser.createdAt || nowIso,
          updatedAt: nowIso
        };
        await safeSetDoc(doc(db, "companies", companyId), companyUpdates);
      }

      return new Response(JSON.stringify({
        success: true,
        expiresAt: nextExpiresAt,
        expiresDate: nextExpiresDate,
        lastPaymentDate: paymentDateIso,
        lastPaymentDateStr: payDateStr,
        lastPaymentAmount: amountVal,
        monthlyAmount: nextMonthlyAmount,
        totalPaid: Math.round(nextTotalPaid * 100) / 100,
        daysPaid: daysPaidNum,
        status: "ativo",
        message: nextExpiresDate
          ? `Conta ativada! PIX em ${formatDateStrBR(payDateStr)} • Próximo vencimento em ${formatDateStrBR(nextExpiresDate)}.`
          : "Conta ativada com acesso vitalício (sem vencimento)!"
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (path.match(/^\/api\/super-admin\/accounts\/[^/]+\/payments$/) && method === "PUT") {
      const parts = path.split("/");
      const userId = parts[4];
      const userSnap = await getDoc(doc(db, "users", userId));
      if (!userSnap.exists()) {
        return new Response(JSON.stringify({ error: "Conta não encontrada." }), { status: 404, headers: { "Content-Type": "application/json" } });
      }
      const existingUser: any = { id: userSnap.id, ...(userSnap.data() as any) };
      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower)) {
        return new Response(JSON.stringify({ error: "A conta do Administrador Supremo não possui pagamentos." }), { status: 400, headers: { "Content-Type": "application/json" } });
      }

      const companyId = resolveUserCompanyId(existingUser);
      const isSharedPrincipal = companyId === DEFAULT_COMPANY_ID;
      const compSnap = !isSharedPrincipal ? await getDoc(doc(db, "companies", companyId)) : null;
      const existingCompany = compSnap?.exists() ? compSnap.data() : null;

      const {
        totalPaid,
        lastPaymentAmount,
        lastPaymentDate,
        paymentNotes,
        paymentHistory
      } = body || {};

      const nowIso = new Date().toISOString();

      let nextHistory: any[] = Array.isArray(existingUser.paymentHistory)
        ? [...existingUser.paymentHistory]
        : Array.isArray(existingCompany?.paymentHistory)
          ? [...existingCompany.paymentHistory]
          : [];

      if (Array.isArray(paymentHistory)) {
        nextHistory = paymentHistory
          .map((item: any) => {
            const parsedItemAmount = parseCurrencyInput(item?.amount);
            const amt = parsedItemAmount !== null ? Math.max(0, Math.round(parsedItemAmount * 100) / 100) : 0;
            const dStr = extractCalendarDateStr(item?.dateStr || item?.date) || getTodayBrazilDateStr();
            return {
              date: dateStrToNoonUtcIso(dStr),
              dateStr: dStr,
              amount: amt,
              days: item?.days ?? null,
              expiresDate: item?.expiresDate ?? null,
              notes: String(item?.notes || "").trim(),
              recordedBy: item?.recordedBy || "SuperAdmin"
            };
          })
          .slice(0, 50);
      }

      let nextTotalPaid: number = Number(existingUser.totalPaid ?? existingCompany?.totalPaid ?? 0) || 0;
      if (totalPaid !== undefined) {
        if (totalPaid === "" || totalPaid === null) {
          nextTotalPaid = 0;
        } else {
          const parsedTotal = parseCurrencyInput(totalPaid);
          if (parsedTotal === null || parsedTotal < 0) {
            return new Response(JSON.stringify({ error: "Informe um valor total recebido válido." }), { status: 400, headers: { "Content-Type": "application/json" } });
          }
          nextTotalPaid = Math.round(parsedTotal * 100) / 100;
        }
      }

      let nextLastAmount: number | null =
        existingUser.lastPaymentAmount ?? existingCompany?.lastPaymentAmount ?? null;
      if (lastPaymentAmount !== undefined) {
        if (lastPaymentAmount === "" || lastPaymentAmount === null) {
          nextLastAmount = null;
        } else {
          const parsedLast = parseCurrencyInput(lastPaymentAmount);
          if (parsedLast === null || parsedLast < 0) {
            return new Response(JSON.stringify({ error: "Informe um valor do último PIX válido." }), { status: 400, headers: { "Content-Type": "application/json" } });
          }
          nextLastAmount = Math.round(parsedLast * 100) / 100;
        }
      }

      let nextLastPayDateStr: string | null =
        existingUser.lastPaymentDateStr ||
        existingCompany?.lastPaymentDateStr ||
        extractCalendarDateStr(existingUser.lastPaymentDate || existingCompany?.lastPaymentDate);
      let nextLastPayDateIso: string | null =
        existingUser.lastPaymentDate || existingCompany?.lastPaymentDate || null;

      if (lastPaymentDate !== undefined) {
        const extracted = extractCalendarDateStr(lastPaymentDate);
        if (!extracted) {
          nextLastPayDateStr = null;
          nextLastPayDateIso = null;
        } else {
          nextLastPayDateStr = extracted;
          nextLastPayDateIso = dateStrToNoonUtcIso(extracted);
        }
      }

      const nextNotes =
        paymentNotes !== undefined
          ? String(paymentNotes).trim()
          : (existingUser.paymentNotes || existingCompany?.paymentNotes || "");

      const userUpdates = {
        ...existingUser,
        companyId,
        totalPaid: nextTotalPaid,
        lastPaymentAmount: nextLastAmount,
        lastPaymentDate: nextLastPayDateIso,
        lastPaymentDateStr: nextLastPayDateStr,
        paymentNotes: nextNotes,
        paymentHistory: nextHistory,
        updatedAt: nowIso
      };
      await safeSetDoc(doc(db, "users", userId), userUpdates);

      if (!isSharedPrincipal) {
        const companyUpdates = {
          ...(existingCompany || {}),
          id: companyId,
          name: existingCompany?.name || existingUser.companyName || `Assistência de ${existingUser.name || emailLower}`,
          ownerId: userId,
          ownerEmail: emailLower,
          totalPaid: nextTotalPaid,
          lastPaymentAmount: nextLastAmount,
          lastPaymentDate: nextLastPayDateIso,
          lastPaymentDateStr: nextLastPayDateStr,
          paymentNotes: nextNotes,
          paymentHistory: nextHistory,
          createdAt: existingCompany?.createdAt || existingUser.createdAt || nowIso,
          updatedAt: nowIso
        };
        await safeSetDoc(doc(db, "companies", companyId), companyUpdates);
      }

      return new Response(JSON.stringify({
        success: true,
        totalPaid: nextTotalPaid,
        lastPaymentAmount: nextLastAmount,
        lastPaymentDateStr: nextLastPayDateStr,
        paymentNotes: nextNotes,
        paymentHistory: nextHistory,
        message: "Valores de pagamento atualizados com sucesso!"
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (path.match(/^\/api\/super-admin\/accounts\/[^/]+\/status$/) && method === "POST") {
      const parts = path.split("/");
      const userId = parts[4];
      const userSnap = await getDoc(doc(db, "users", userId));
      if (!userSnap.exists()) {
        return new Response(JSON.stringify({ error: "Conta não encontrada." }), { status: 404, headers: { "Content-Type": "application/json" } });
      }
      const existingUser: any = { id: userSnap.id, ...(userSnap.data() as any) };
      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower)) {
        return new Response(JSON.stringify({ error: "Não é permitido bloquear a conta do Administrador Supremo." }), { status: 400, headers: { "Content-Type": "application/json" } });
      }

      const rawStatus = String(body?.status || "").toLowerCase();
      const nextUserStatus = ["ativo", "pendente", "bloqueado"].includes(rawStatus) ? rawStatus : "bloqueado";
      const nextCompStatus = nextUserStatus === "ativo" ? "active" : nextUserStatus;
      const nowIso = new Date().toISOString();
      const companyId = resolveUserCompanyId(existingUser);

      await safeSetDoc(doc(db, "users", userId), { ...existingUser, companyId, status: nextUserStatus, updatedAt: nowIso }, { merge: true });

      if (companyId !== DEFAULT_COMPANY_ID) {
        const compSnap = await getDoc(doc(db, "companies", companyId));
        const existingCompany = compSnap.exists() ? compSnap.data() : null;
        await safeSetDoc(doc(db, "companies", companyId), {
          ...(existingCompany || {}),
          id: companyId,
          name: existingCompany?.name || existingUser.companyName || `Assistência de ${existingUser.name || emailLower}`,
          ownerId: userId,
          ownerEmail: emailLower,
          status: nextCompStatus,
          createdAt: existingCompany?.createdAt || existingUser.createdAt || nowIso,
          updatedAt: nowIso
        }, { merge: true });
      }

      return new Response(JSON.stringify({ success: true, status: nextUserStatus, message: "Status atualizado com sucesso!" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (path.match(/^\/api\/super-admin\/accounts\/[^/]+$/) && method === "DELETE") {
      const parts = path.split("/");
      const userId = parts[4];
      const userSnap = await getDoc(doc(db, "users", userId));
      if (!userSnap.exists()) {
        return new Response(JSON.stringify({ error: "Conta não encontrada." }), { status: 404, headers: { "Content-Type": "application/json" } });
      }
      const existingUser: any = { id: userSnap.id, ...(userSnap.data() as any) };
      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower) || userId === "u-1") {
        return new Response(JSON.stringify({ error: "A conta do Administrador Supremo não pode ser removida." }), { status: 400, headers: { "Content-Type": "application/json" } });
      }
      await deleteDoc(doc(db, "users", userId));
      return new Response(JSON.stringify({ success: true, message: "Conta removida com sucesso." }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    // 1. Firebase Config route
    if (path === "/api/config/firebase") {
      return new Response(JSON.stringify(firebaseConfig), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 1.1 Config Feedback route
    if (path === "/api/config/feedback") {
      if (method === "GET") {
        const docRef = doc(db, "config", "feedback");
        const docSnap = await getDoc(docRef);
        let config = docSnap.exists() ? docSnap.data() : null;
        if (!config) {
          config = {
            enabled: true,
            delayHours: 3,
            messageTemplate: "Olá, {cliente}! Tudo bem? Passando para saber se deu tudo certo com o seu {aparelho} ({marca} {modelo}). O que você achou do nosso atendimento e da manutenção? Seu feedback é muito importante para nós! 👇",
            readyMessageTemplate: "Olá, {cliente}! O seu aparelho ({aparelho} {marca} {modelo}) sob OS número {numero_os} já está PRONTO para retirada em nossa assistência!\n\nValor total do serviço: R$ {valor}.\n\nEstamos te aguardando!",
            entryMessageTemplate: "Olá, {cliente}! Recebemos o seu aparelho ({aparelho} {marca} {modelo}) em nossa assistência técnica sob a OS número {numero_os}.\n\nVocê pode acompanhar o andamento do serviço diretamente conosco. Obrigado pela preferência!",
            googleReviewUrl: ""
          };
        } else {
          if (!config.readyMessageTemplate) {
            config.readyMessageTemplate = "Olá, {cliente}! O seu aparelho ({aparelho} {marca} {modelo}) sob OS número {numero_os} já está PRONTO para retirada em nossa assistência!\n\nValor total do serviço: R$ {valor}.\n\nEstamos te aguardando!";
          }
          if (!config.entryMessageTemplate) {
            config.entryMessageTemplate = "Olá, {cliente}! Recebemos o seu aparelho ({aparelho} {marca} {modelo}) em nossa assistência técnica sob a OS número {numero_os}.\n\nVocê pode acompanhar o andamento do serviço diretamente conosco. Obrigado pela preferência!";
          }
        }
        return new Response(JSON.stringify(config), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (method === "POST") {
        const config = {
          enabled: body.enabled !== undefined ? !!body.enabled : true,
          delayHours: Number(body.delayHours) >= 0 ? Number(body.delayHours) : 3,
          messageTemplate: body.messageTemplate || "",
          readyMessageTemplate: body.readyMessageTemplate || "Olá, {cliente}! O seu aparelho ({aparelho} {marca} {modelo}) sob OS número {numero_os} já está PRONTO para retirada em nossa assistência!\n\nValor total do serviço: R$ {valor}.\n\nEstamos te aguardando!",
          entryMessageTemplate: body.entryMessageTemplate || "Olá, {cliente}! Recebemos o seu aparelho ({aparelho} {marca} {modelo}) em nossa assistência técnica sob a OS número {numero_os}.\n\nVocê pode acompanhar o andamento do serviço diretamente conosco. Obrigado pela preferência!",
          googleReviewUrl: body.googleReviewUrl || ""
        };
        await setDoc(doc(db, "config", "feedback"), config);
        return new Response(JSON.stringify(config), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    // 1.2 Dedicated Feedbacks REST & Sync
    if (path === "/api/feedbacks/sync" && method === "POST") {
      const [atSnap, fbSnap, vendSnap, cliSnap] = await Promise.all([
        getDocs(collection(db, "atendimentos")),
        getDocs(collection(db, "feedbacks")),
        getDocs(collection(db, "vendas")),
        getDocs(collection(db, "clientes"))
      ]);

      const atendimentos = getDocsData(atSnap);
      const feedbacks = getDocsData(fbSnap);
      const vendas = getDocsData(vendSnap);
      const clientes = getDocsData(cliSnap);

      const cfgSnap = await getDoc(doc(db, "config", "feedback"));
      const cfg = cfgSnap.exists() ? cfgSnap.data() : {
        enabled: true,
        delayHours: 3,
        messageTemplate: "Olá, {cliente}! Tudo bem? Passando para saber se deu tudo certo com o seu {aparelho} ({marca} {modelo}). O que você achou do nosso atendimento e da manutenção? Seu feedback é muito importante para nós! 👇",
        googleReviewUrl: ""
      };

      const existingAtIds = new Set(feedbacks.map(f => f.atendimentoId).filter(Boolean));
      const existingVendIds = new Set(feedbacks.map(f => f.vendaId).filter(Boolean));

      let syncedCount = 0;
      const finalizedAts = atendimentos.filter(a => 
        a.status === "finalizado" || 
        a.detailedStatus === "Pronto para entrega" || 
        a.detailedStatus === "Entregue / Finalizado"
      );

      for (const at of finalizedAts) {
        if (!existingAtIds.has(at.id)) {
          let clientName = "Cliente";
          let clientPhone = "";
          const foundCli = clientes.find(c => c.id === at.clienteId || (c.name && at.clienteId && c.name.toLowerCase() === String(at.clienteId).toLowerCase()));
          if (foundCli) {
            clientName = foundCli.name || clientName;
            clientPhone = foundCli.phone || clientPhone;
          }

          const delayHours = Number(cfg.delayHours) >= 0 ? Number(cfg.delayHours) : 3;
          const scheduledTime = new Date(Date.now() + delayHours * 3600000).toISOString();
          const valorFmt = Number(at.totalAmount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          
          let msg = cfg.messageTemplate || "Olá, {cliente}! Tudo bem? Passando para saber se deu tudo certo com o seu {aparelho} ({marca} {modelo}). O que você achou do nosso atendimento e da manutenção? Seu feedback é muito importante para nós! 👇";
          msg = msg
            .replace(/{cliente}/g, clientName)
            .replace(/{aparelho}/g, at.item || "aparelho")
            .replace(/{marca}/g, at.brand || "")
            .replace(/{modelo}/g, at.model || "")
            .replace(/{numero_os}/g, at.controlNumber || "")
            .replace(/{valor}/g, valorFmt);

          const fbId = "fb-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
          const newFb = {
            id: fbId,
            clienteId: at.clienteId || "",
            clienteName: clientName,
            clientePhone: clientPhone,
            atendimentoId: at.id,
            controlNumber: at.controlNumber || "",
            item: at.item || "",
            brand: at.brand || "",
            model: at.model || "",
            scheduledTime,
            status: "pending",
            messageText: msg,
            createdAt: new Date().toISOString()
          };
          await setDoc(doc(db, "feedbacks", fbId), newFb);
          syncedCount++;
          existingAtIds.add(at.id);
        }
      }

      for (const v of vendas.filter(v => v.status !== "estornada" && v.clienteName && v.clienteName !== "Consumidor Final")) {
        if (!existingVendIds.has(v.id)) {
          let clientPhone = "";
          const foundCli = clientes.find(c => c.id === v.clienteId || (c.name && v.clienteName && c.name.toLowerCase() === v.clienteName.toLowerCase()));
          if (foundCli) clientPhone = foundCli.phone || "";

          const delayHours = Number(cfg.delayHours) >= 0 ? Number(cfg.delayHours) : 3;
          const scheduledTime = new Date(Date.now() + delayHours * 3600000).toISOString();
          const itemsSummary = (v.items || []).map((i: any) => `${i.name} (x${i.quantity})`).join(", ");

          const msg = `Olá, ${v.clienteName}! Tudo bem? Passando para agradecer sua compra (${itemsSummary}) em nossa loja! O que você achou dos produtos e do nosso atendimento? Seu feedback é muito importante para nós! 👇`;

          const fbId = "fb-venda-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
          const newFb = {
            id: fbId,
            clienteId: v.clienteId || "",
            clienteName: v.clienteName,
            clientePhone: clientPhone,
            vendaId: v.id,
            controlNumber: `Venda #${v.id.slice(-6)}`,
            item: itemsSummary || "Compra na Loja",
            brand: "",
            model: "",
            scheduledTime,
            status: "pending",
            messageText: msg,
            createdAt: new Date().toISOString()
          };
          await setDoc(doc(db, "feedbacks", fbId), newFb);
          syncedCount++;
          existingVendIds.add(v.id);
        }
      }

      const updatedFbSnap = await getDocs(collection(db, "feedbacks"));
      const updatedList = getDocsData(updatedFbSnap).sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      return new Response(JSON.stringify({
        success: true,
        syncedCount,
        totalFeedbacks: updatedList.length,
        feedbacks: updatedList
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path === "/api/feedbacks" && method === "GET") {
      const snap = await getDocs(collection(db, "feedbacks"));
      const list = getDocsData(snap).sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      return new Response(JSON.stringify(list), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path === "/api/feedbacks" && method === "POST") {
      const fbId = "fb-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
      const newFeedback = {
        id: fbId,
        clienteId: body.clienteId || "",
        clienteName: body.clienteName || "Cliente",
        clientePhone: body.clientePhone || "",
        atendimentoId: body.atendimentoId || "",
        vendaId: body.vendaId || "",
        controlNumber: body.controlNumber || "",
        item: body.item || "",
        brand: body.brand || "",
        model: body.model || "",
        scheduledTime: body.scheduledTime || new Date().toISOString(),
        status: "pending",
        messageText: body.messageText || "",
        createdAt: new Date().toISOString()
      };
      await setDoc(doc(db, "feedbacks", fbId), newFeedback);
      return new Response(JSON.stringify(newFeedback), {
        status: 201,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path.startsWith("/api/feedbacks/") && method === "PUT") {
      const fbId = path.replace("/api/feedbacks/", "");
      const fbRef = doc(db, "feedbacks", fbId);
      const fbSnap = await getDoc(fbRef);
      if (!fbSnap.exists()) {
        return new Response(JSON.stringify({ error: "Feedback não encontrado" }), {
          status: 404,
          headers: { "Content-Type": "application/json" }
        });
      }
      const existing = getDocData(fbSnap);
      const updated = {
        ...existing,
        ...body,
        sentAt: body.status === "sent" ? (existing.sentAt || new Date().toISOString()) : existing.sentAt
      };
      await setDoc(fbRef, updated);
      return new Response(JSON.stringify(updated), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path.startsWith("/api/feedbacks/") && method === "DELETE") {
      const fbId = path.replace("/api/feedbacks/", "");
      const fbRef = doc(db, "feedbacks", fbId);
      await deleteDoc(fbRef);
      return new Response(JSON.stringify({ success: true, id: fbId }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }


    // 1.2 Config Status route
    if (path === "/api/config/status") {
      const defaultStatuses = [
        "Aguardando técnico",
        "Em avaliação",
        "Aguardando aprovação do cliente",
        "Aprovado pelo cliente",
        "Reprovado pelo cliente",
        "Em manutenção",
        "Pronto para entrega",
        "Aguardando peça(s)",
        "Peça(s) na assistência",
        "Aguardando pagamento",
        "Sem conserto",
        "Não reclamado/Abandonado"
      ];

      if (method === "GET") {
        const docSnap = await getDoc(doc(db, "config", "status"));
        let docData = docSnap.exists() ? docSnap.data() : null;
        if (!docData || !docData.list) {
          docData = { list: defaultStatuses };
          await setDoc(doc(db, "config", "status"), docData);
        }
        return new Response(JSON.stringify(docData.list), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (method === "POST") {
        const newStatus = body.status;
        if (!newStatus || typeof newStatus !== "string" || !newStatus.trim()) {
          return new Response(JSON.stringify({ error: "Status inválido" }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }
        const docSnap = await getDoc(doc(db, "config", "status"));
        let docData = docSnap.exists() ? docSnap.data() : null;
        let list = docData && docData.list ? docData.list : [...defaultStatuses];
        const trimmed = newStatus.trim();
        if (!list.includes(trimmed)) {
          list.push(trimmed);
          await setDoc(doc(db, "config", "status"), { list });
        }
        return new Response(JSON.stringify(list), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (method === "DELETE") {
        const statusToDelete = body.status;
        if (!statusToDelete || typeof statusToDelete !== "string") {
          return new Response(JSON.stringify({ error: "Status inválido" }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }
        const docSnap = await getDoc(doc(db, "config", "status"));
        let docData = docSnap.exists() ? docSnap.data() : null;
        if (!docData || !docData.list) {
          return new Response(JSON.stringify({ error: "Configuração não encontrada" }), {
            status: 404,
            headers: { "Content-Type": "application/json" }
          });
        }
        const updatedList = docData.list.filter((s: string) => s !== statusToDelete);
        await setDoc(doc(db, "config", "status"), { list: updatedList });
        return new Response(JSON.stringify(updatedList), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    // 1.3 Clear test data route
    if (path === "/api/admin/clear-test-data" && method === "POST") {
      const collectionsToClear = ["atendimentos", "pagamentos", "despesas", "vendas", "agendamentos", "feedbacks"];
      for (const colName of collectionsToClear) {
        const snap = await getDocs(collection(db, colName));
        for (const d of snap.docs) {
          await deleteDoc(d.ref);
        }
      }
      await setDoc(doc(db, "config", "main"), {
        nextControlNumber: 1,
        updatedAt: new Date().toISOString()
      }, { merge: true });

      return new Response(JSON.stringify({ success: true, message: "Todos os dados de teste foram zerados com sucesso." }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Config Theme route (tenant-aware)
    if (path === "/api/config/theme") {
      const currentSessionUser = getAuthUser();
      const companyId = currentSessionUser?.companyId || DEFAULT_COMPANY_ID;
      const themeDocId = getConfigDocId("theme", companyId);
      if (method === "GET") {
        const snap = await getDoc(doc(db, "config", themeDocId));
        if (snap.exists()) {
          return new Response(JSON.stringify(convertFromFirestore(snap.data())), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        return new Response(JSON.stringify({ mode: "light", primaryColor: "#1E88E5", headerColor: "#1E88E5" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
      if (method === "POST" || method === "PUT") {
        const updated = { ...body, companyId, updatedAt: new Date().toISOString() };
        await safeSetDoc(doc(db, "config", themeDocId), updated, { merge: true });
        return new Response(JSON.stringify(updated), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    // Current Authenticated Session Info
    if (path === "/api/auth/me" && method === "GET") {
      const memUser = getAuthUser();
      const fbUser = auth.currentUser;
      const targetEmail = String(memUser?.email || fbUser?.email || "").trim().toLowerCase();
      const targetId = memUser?.id || fbUser?.uid || "";

      if (!targetEmail && !targetId) {
        return new Response(JSON.stringify({ error: "Não autenticado" }), {
          status: 401,
          headers: { "Content-Type": "application/json" }
        });
      }

      let dbUser: any = targetId ? getDocData(await getDoc(doc(db, "users", targetId))) : null;
      if (!dbUser && targetEmail) {
        dbUser = await findUserByEmailClient(targetEmail);
      }

      if (!dbUser) {
        if (isSuperAdminEmail(targetEmail) || LEGACY_MASTER_EMAILS.has(targetEmail)) {
          return new Response(JSON.stringify({
            user: {
              id: targetId || "u-admin-master",
              name: memUser?.name || fbUser?.displayName || "Michel (Administrador)",
              email: targetEmail,
              role: "admin",
              companyId: DEFAULT_COMPANY_ID,
              isSuperAdmin: isSuperAdminEmail(targetEmail),
              status: "ativo"
            }
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ error: "Usuário não encontrado" }), {
          status: 401,
          headers: { "Content-Type": "application/json" }
        });
      }

      const companyId = resolveUserCompanyId(dbUser);
      const compSnap = companyId !== DEFAULT_COMPANY_ID ? await getDoc(doc(db, "companies", companyId)) : null;
      const companyDoc = compSnap?.exists() ? getDocData(compSnap) : null;
      let ownerAdminDoc: any = null;
      if (dbUser.role !== "admin") {
        const allUsers = getDocsData(await getDocs(collection(db, "users")));
        if (dbUser.createdBy) {
          ownerAdminDoc = allUsers.find((u: any) => u.id === dbUser.createdBy && u.role === "admin") || null;
        } else if (companyId !== DEFAULT_COMPANY_ID) {
          ownerAdminDoc = allUsers.find((u: any) => resolveUserCompanyId(u) === companyId && u.role === "admin") || null;
        }
      }
      const access = evaluateUserAccess(dbUser, companyDoc, ownerAdminDoc);
      if (!access.allowed) {
        return new Response(JSON.stringify({ error: access.message || "Acesso negado" }), {
          status: 401,
          headers: { "Content-Type": "application/json" }
        });
      }

      const emailLower = String(dbUser.email || targetEmail).trim().toLowerCase();
      const effectiveRole = (dbUser.role === "admin" || LEGACY_MASTER_EMAILS.has(emailLower)) ? "admin" : "employee";
      const safeUser = sanitizeUser({ ...dbUser, role: effectiveRole, companyId }, {
        expiresAt: access.expiresAt ?? null,
        expiresDate: access.expiresDate ?? null,
        daysRemaining: access.daysRemaining ?? null
      });
      return new Response(JSON.stringify({ user: safeUser }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Register new store account
    if (path === "/api/auth/register" && method === "POST") {
      const { name, companyName, email, password, phone } = body || {};
      const emailLower = String(email || "").trim().toLowerCase();
      const cleanName = String(name || "").trim();
      const cleanPassword = String(password || "");
      const cleanPhone = String(phone || "").trim();

      if (!emailLower || !emailLower.includes("@") || !emailLower.includes(".")) {
        return new Response(JSON.stringify({ message: "Informe um e-mail válido." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
      if (cleanPassword.length < 6) {
        return new Response(JSON.stringify({ message: "A senha deve ter pelo menos 6 caracteres." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      const existing = await findUserByEmailClient(emailLower);
      if (existing || LEGACY_MASTER_EMAILS.has(emailLower)) {
        return new Response(JSON.stringify({ message: "Este e-mail já está cadastrado. Faça login para acessar sua conta." }), {
          status: 409,
          headers: { "Content-Type": "application/json" }
        });
      }

      const nowIso = new Date().toISOString();
      const companyId = "comp-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
      const userId = "u-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
      const displayName = cleanName || emailLower.split("@")[0];
      const storeName = String(companyName || "").trim() || `Assistência de ${displayName}`;

      await safeSetDoc(doc(db, "companies", companyId), {
        id: companyId,
        name: storeName,
        ownerId: userId,
        ownerName: displayName,
        ownerEmail: emailLower,
        phone: cleanPhone,
        plan: "free",
        status: "pendente",
        expiresAt: null,
        maxUsers: 10,
        maxOrdersPerMonth: 1000,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      const newUserDoc = {
        id: userId,
        name: displayName,
        email: emailLower,
        phone: cleanPhone,
        password: cleanPassword,
        role: "admin",
        status: "pendente",
        expiresAt: null,
        companyId,
        companyName: storeName,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: userId
      };
      await safeSetDoc(doc(db, "users", userId), newUserDoc);

      return new Response(JSON.stringify({
        pendingApproval: true,
        user: sanitizeUser(newUserDoc),
        message: "Conta cadastrada com sucesso! Aguardando liberação e ativação do acesso pelo Administrador Principal após pagamento."
      }), {
        status: 201,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 2. Firebase Auth Login & Sync route
    if (path === "/api/auth/firebase-login" && method === "POST") {
      const { email, name, uid, companyName, phone } = body;
      if (!email) {
        return new Response(JSON.stringify({ message: "E-mail é obrigatório." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      const emailLower = String(email).trim().toLowerCase();
      let existingUser = await findUserByEmailClient(emailLower);
      if (!existingUser && uid) {
        const snap = await getDoc(doc(db, "users", String(uid)));
        if (snap.exists()) existingUser = getDocData(snap);
      }

      let userToReturn: any = null;

      if (!existingUser) {
        const nowIso = new Date().toISOString();
        const isLegacyMaster = LEGACY_MASTER_EMAILS.has(emailLower);
        const companyId = isLegacyMaster
          ? DEFAULT_COMPANY_ID
          : "comp-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
        const docId = String(uid || ("u-" + Date.now()));
        const displayName = String(name || "").trim() || emailLower.split("@")[0];
        const storeName = String(companyName || "").trim() || `Assistência de ${displayName}`;
        const initialStatus = isLegacyMaster ? "ativo" : "pendente";

        if (!isLegacyMaster) {
          await safeSetDoc(doc(db, "companies", companyId), {
            id: companyId,
            name: storeName,
            ownerId: docId,
            ownerName: displayName,
            ownerEmail: emailLower,
            phone: String(phone || "").trim(),
            plan: "free",
            status: "pendente",
            expiresAt: null,
            maxUsers: 10,
            maxOrdersPerMonth: 1000,
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }

        const newUser = {
          id: docId,
          name: displayName,
          email: emailLower,
          phone: String(phone || "").trim(),
          role: "admin",
          status: initialStatus,
          expiresAt: null,
          companyId,
          companyName: isLegacyMaster ? "Minha Assistência.Tech" : storeName,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: docId
        };

        await safeSetDoc(doc(db, "users", docId), newUser);
        if (!isLegacyMaster) {
          return new Response(JSON.stringify({
            pendingApproval: true,
            message: "Conta registrada com sucesso! Aguardando liberação e ativação pelo Administrador Principal após pagamento."
          }), {
            status: 403,
            headers: { "Content-Type": "application/json" }
          });
        }
        userToReturn = sanitizeUser(newUser);
      } else {
        const userCompanyId = resolveUserCompanyId(existingUser);
        const compSnap = userCompanyId !== DEFAULT_COMPANY_ID ? await getDoc(doc(db, "companies", userCompanyId)) : null;
        const companyDoc = compSnap?.exists() ? getDocData(compSnap) : null;
        let ownerAdminDoc: any = null;
        if (existingUser.role !== "admin") {
          const allUsers = getDocsData(await getDocs(collection(db, "users")));
          if (existingUser.createdBy) {
            ownerAdminDoc = allUsers.find((u: any) => u.id === existingUser.createdBy && u.role === "admin") || null;
          } else if (userCompanyId !== DEFAULT_COMPANY_ID) {
            ownerAdminDoc = allUsers.find((u: any) => resolveUserCompanyId(u) === userCompanyId && u.role === "admin") || null;
          }
        }

        const access = evaluateUserAccess(existingUser, companyDoc, ownerAdminDoc);
        if (!access.allowed) {
          return new Response(JSON.stringify({
            pendingApproval: access.pendingApproval,
            expired: access.expired,
            message: access.message
          }), {
            status: 403,
            headers: { "Content-Type": "application/json" }
          });
        }

        const isLegacyMaster = LEGACY_MASTER_EMAILS.has(emailLower);
        const effectiveRole = (existingUser.role === "admin" || isLegacyMaster) ? "admin" : "employee";
        userToReturn = sanitizeUser({
          ...existingUser,
          name: existingUser.name || name || emailLower.split("@")[0],
          email: emailLower,
          role: effectiveRole,
          companyId: userCompanyId
        }, {
          expiresAt: access.expiresAt ?? null,
          expiresDate: access.expiresDate ?? null,
          daysRemaining: access.daysRemaining ?? null
        });
      }

      return new Response(JSON.stringify({ user: userToReturn, token: "client-side-session-token-" + userToReturn.id }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Quick Admin Login
    if (path === "/api/auth/quick-admin" && method === "POST") {
      const usersSnap = await getDocs(collection(db, "users"));
      const allUsers = getDocsData(usersSnap);
      
      const adminUser = allUsers.find(u => u.email?.toLowerCase() === "michel.lima20000@gmail.com") ||
                        allUsers.find(u => u.role === "admin");

      if (adminUser) {
        return new Response(JSON.stringify({
          user: sanitizeUser({ ...adminUser, role: "admin", status: "ativo" }),
          token: "client-admin-token-" + adminUser.id
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      return new Response(JSON.stringify({
        user: {
          id: "u-admin-master",
          name: "Michel (Administrador)",
          email: "michel.lima20000@gmail.com",
          role: "admin",
          companyId: DEFAULT_COMPANY_ID,
          isSuperAdmin: true,
          status: "ativo"
        },
        token: "client-admin-master-token"
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Email/Password login
    if (path === "/api/auth/login" && method === "POST") {
      const { email, password } = body;
      const emailLower = String(email || "").trim().toLowerCase();
      const foundUser = await findUserByEmailClient(emailLower);

      if (foundUser) {
        const isLegacyMaster = LEGACY_MASTER_EMAILS.has(emailLower);
        const isUserAdmin = foundUser.role === "admin" || isLegacyMaster;
        const passwordMatches = foundUser.password === password ||
          (isLegacyMaster && (password === "admin" || password === "88122526Mi@#$"));

        if (passwordMatches) {
          const effectiveCompanyId = resolveUserCompanyId(foundUser);
          const compSnap = effectiveCompanyId !== DEFAULT_COMPANY_ID ? await getDoc(doc(db, "companies", effectiveCompanyId)) : null;
          const companyDoc = compSnap?.exists() ? getDocData(compSnap) : null;
          let ownerAdminDoc: any = null;
          if (foundUser.role !== "admin") {
            const allUsers = getDocsData(await getDocs(collection(db, "users")));
            if (foundUser.createdBy) {
              ownerAdminDoc = allUsers.find((u: any) => u.id === foundUser.createdBy && u.role === "admin") || null;
            } else if (effectiveCompanyId !== DEFAULT_COMPANY_ID) {
              ownerAdminDoc = allUsers.find((u: any) => resolveUserCompanyId(u) === effectiveCompanyId && u.role === "admin") || null;
            }
          }

          const access = evaluateUserAccess(foundUser, companyDoc, ownerAdminDoc);
          if (!access.allowed) {
            return new Response(JSON.stringify({
              pendingApproval: access.pendingApproval,
              expired: access.expired,
              message: access.message
            }), {
              status: 403,
              headers: { "Content-Type": "application/json" }
            });
          }

          const safeUser = sanitizeUser({
            ...foundUser,
            role: isUserAdmin ? "admin" : (foundUser.role || "employee"),
            companyId: effectiveCompanyId
          }, {
            expiresAt: access.expiresAt ?? null,
            expiresDate: access.expiresDate ?? null,
            daysRemaining: access.daysRemaining ?? null
          });

          return new Response(JSON.stringify({
            user: safeUser,
            token: "client-session-token-" + foundUser.id
          }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
      }

      if (LEGACY_MASTER_EMAILS.has(emailLower) && (password === "admin" || password === "88122526Mi@#$")) {
        return new Response(JSON.stringify({
          user: {
            id: "u-admin-master",
            name: "Michel (Administrador)",
            email: emailLower,
            role: "admin",
            companyId: DEFAULT_COMPANY_ID,
            isSuperAdmin: isSuperAdminEmail(emailLower),
            status: "ativo"
          },
          token: "client-session-token-master"
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      return new Response(JSON.stringify({ message: "E-mail ou senha incorretos." }), {
        status: 401,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 3. Stats Dashboard route
    if (path === "/api/stats" && method === "GET") {
      const atendimentosSnap = await getDocs(collection(db, "atendimentos"));
      const atendimentos = getDocsData(atendimentosSnap);

      const pagamentosSnap = await getDocs(collection(db, "pagamentos"));
      const pagamentos = getDocsData(pagamentosSnap);

      const despesasSnap = await getDocs(collection(db, "despesas"));
      const despesas = getDocsData(despesasSnap);

      const vendasSnap = await getDocs(collection(db, "vendas"));
      const vendas = getDocsData(vendasSnap);

      const naAssistenciaCount = atendimentos.filter(a => a.status === "na_assistencia").length;
      const entregaCount = atendimentos.filter(a => a.status === "entrega").length;

      // Get target date with local offset (defaults to 180 min / UTC-3 for Brazil if not specified)
      const offsetParam = urlObj.searchParams.get("offset");
      const offsetQuery = offsetParam !== null && offsetParam !== "" ? Number(offsetParam) : 180;
      const effectiveOffset = !isNaN(offsetQuery) ? offsetQuery : 180;

      const todayQuery = urlObj.searchParams.get("today");
      const todayStr = todayQuery || new Date(Date.now() - (effectiveOffset * 60000)).toISOString().substring(0, 10);

      const getLocalDateStr = (isoString: string) => {
        if (!isoString) return "";
        const str = String(isoString).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
          return str;
        }
        const date = new Date(str);
        if (isNaN(date.getTime())) return str.substring(0, 10);
        const localTime = new Date(date.getTime() - (effectiveOffset * 60000));
        return localTime.toISOString().substring(0, 10);
      };

      const isDateMatchToday = (dateVal: any) => {
        if (!dateVal) return false;
        const local = getLocalDateStr(dateVal);
        return local === todayStr;
      };

      // Set of estornada sales to exclude
      const estornadaVendaIds = new Set(
        vendas.filter((v: any) => v.status === "estornada").map((v: any) => v.id)
      );

      let cash = 0;
      let card = 0;
      let totalCollected = 0;

      const todayPagamentos = pagamentos.filter((p: any) => {
        if (!p.date || !isDateMatchToday(p.date)) return false;
        if (p.status === "estornada") return false;
        if (p.vendaId && estornadaVendaIds.has(p.vendaId)) return false;
        return true;
      });

      // Deduplicate today payments by atendimentoId to prevent double-counting accidental duplicates
      const seenOrderIds = new Set<string>();
      const uniqueTodayPayments: any[] = [];
      todayPagamentos.forEach((p: any) => {
        if (p.atendimentoId) {
          if (seenOrderIds.has(p.atendimentoId)) {
            return;
          }
          seenOrderIds.add(p.atendimentoId);
        }
        uniqueTodayPayments.push(p);
      });

      let directSalesTotal = 0;
      let serviceOrdersTotal = 0;

      uniqueTodayPayments.forEach((p: any) => {
        const amount = Number(p.totalAmount || 0);
        if (p.splitPayments) {
          cash += Number(p.splitPayments.cash || 0);
          card += Number(p.splitPayments.pix || 0) + Number(p.splitPayments.debit || 0) + Number(p.splitPayments.credit || 0);
        } else if (p.method === "cash") {
          cash += amount;
        } else {
          card += amount;
        }
        totalCollected += amount;

        if (p.atendimentoId) {
          serviceOrdersTotal += amount;
        } else {
          directSalesTotal += amount;
        }
      });

      const pending = atendimentos
        .filter(a => a.status !== "finalizado")
        .reduce((acc, a) => acc + (Number(a.totalAmount) || 0), 0);

      const todayDespesas = despesas.filter(d => d.date && isDateMatchToday(d.date));
      const expenses = todayDespesas.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);

      return new Response(JSON.stringify({
        naAssistenciaCount,
        entregaCount,
        financials: {
          cash,
          card,
          pending,
          expenses,
          totalCollected,
          directSalesTotal,
          serviceOrdersTotal
        }
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 4. Reports & Closed OS route
    if (path === "/api/reports" && method === "GET") {
      const type = urlObj.searchParams.get("type");
      const dateParam = urlObj.searchParams.get("date");
      const startDateParam = urlObj.searchParams.get("startDate");
      const endDateParam = urlObj.searchParams.get("endDate");
      const offsetParam = urlObj.searchParams.get("offset");
      const offsetQuery = offsetParam ? Number(offsetParam) : null;

      const pagamentosSnap = await getDocs(collection(db, "pagamentos"));
      const pagamentos = getDocsData(pagamentosSnap);

      const despesasSnap = await getDocs(collection(db, "despesas"));
      const despesas = getDocsData(despesasSnap);

      const atendimentosSnap = await getDocs(collection(db, "atendimentos"));
      const atendimentos = getDocsData(atendimentosSnap);

      const vendasSnap = await getDocs(collection(db, "vendas"));
      const vendas = getDocsData(vendasSnap);

      const produtosSnap = await getDocs(collection(db, "produtos"));
      const produtos = getDocsData(produtosSnap);

      const productCostMap = new Map<string, number>();
      produtos.forEach((p: any) => {
        productCostMap.set(p.id, Number(p.cost) || 0);
      });

      const effectiveOffset = offsetQuery !== null && !isNaN(offsetQuery) ? offsetQuery : 180;
      const getLocalDateStr = (isoString: string) => {
        if (!isoString) return "";
        const str = String(isoString).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
          return str;
        }
        const date = new Date(str);
        if (isNaN(date.getTime())) return str.substring(0, 10);
        const localTime = new Date(date.getTime() - (effectiveOffset * 60000));
        return localTime.toISOString().substring(0, 10);
      };

      let filteredPayments: any[] = [];
      let startLimitStr: string;
      let endLimitStr: string;

      if (type === "daily") {
        const targetDateStr = dateParam || new Date(Date.now() - (effectiveOffset * 60000)).toISOString().substring(0, 10);
        startLimitStr = targetDateStr;
        endLimitStr = targetDateStr;
      } else {
        startLimitStr = startDateParam || new Date(Date.now() - (effectiveOffset * 60000)).toISOString().substring(0, 10);
        endLimitStr = endDateParam || new Date(Date.now() - (effectiveOffset * 60000)).toISOString().substring(0, 10);
      }

      // Set of estornada sales to exclude
      const estornadaVendaIds = new Set(
        vendas.filter((v: any) => v.status === "estornada").map((v: any) => v.id)
      );

      const rawFilteredPayments = pagamentos.filter((p: any) => {
        if (!p.date) return false;
        if (p.status === "estornada") return false;
        if (p.vendaId && estornadaVendaIds.has(p.vendaId)) return false;
        const localDate = getLocalDateStr(p.date);
        return localDate >= startLimitStr && localDate <= endLimitStr;
      });

      const seenOrderPayIds = new Set<string>();
      filteredPayments = [];
      rawFilteredPayments.forEach((p: any) => {
        if (p.atendimentoId) {
          if (seenOrderPayIds.has(p.atendimentoId)) {
            return;
          }
          seenOrderPayIds.add(p.atendimentoId);
        }
        filteredPayments.push(p);
      });

      const filteredExpenses = despesas.filter((d: any) => {
        if (!d.date) return false;
        const localDate = getLocalDateStr(d.date);
        return localDate >= startLimitStr && localDate <= endLimitStr;
      });

      const closedOrders = atendimentos.filter((a: any) => {
        if (a.status !== "finalizado" || !a.exitDate) return false;
        const localDate = getLocalDateStr(a.exitDate);
        return localDate >= startLimitStr && localDate <= endLimitStr;
      });

      const filteredVendas = vendas.filter((v: any) => {
        if (!v.date || v.status === "estornada") return false;
        const localDate = getLocalDateStr(v.date);
        return localDate >= startLimitStr && localDate <= endLimitStr;
      });

      let directSalesRevenue = 0;
      let directSalesCost = 0;
      filteredVendas.forEach((v: any) => {
        const items = v.items || [];
        items.forEach((item: any) => {
          const qty = Number(item.quantity) || 1;
          const price = Number(item.price) || 0;
          const cost = item.cost !== undefined && item.cost !== null ? Number(item.cost) : (productCostMap.get(item.productId) || 0);
          directSalesRevenue += price * qty;
          directSalesCost += cost * qty;
        });
      });

      let serviceProductsRevenue = 0;
      let serviceProductsCost = 0;
      closedOrders.forEach((a: any) => {
        const productsUsed = a.products || [];
        productsUsed.forEach((p: any) => {
          const qty = Number(p.quantity) || 1;
          const price = Number(p.price) || 0;
          const cost = p.cost !== undefined && p.cost !== null ? Number(p.cost) : (productCostMap.get(p.productId) || 0);
          serviceProductsRevenue += price * qty;
          serviceProductsCost += cost * qty;
        });
      });

      const productRevenue = directSalesRevenue + serviceProductsRevenue;
      const productCost = directSalesCost + serviceProductsCost;
      const productGrossProfit = productRevenue - productCost;

      let totalCash = 0;
      let totalCard = 0;
      filteredPayments.forEach(p => {
        const amount = Number(p.totalAmount || 0);
        if (p.splitPayments) {
          totalCash += Number(p.splitPayments.cash || 0);
          totalCard += Number(p.splitPayments.pix || 0) + Number(p.splitPayments.debit || 0) + Number(p.splitPayments.credit || 0);
        } else if (p.method === "cash") {
          totalCash += amount;
        } else {
          totalCard += amount;
        }
      });

      const totalRevenue = totalCash + totalCard;
      const totalExpense = filteredExpenses.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
      const grossProfit = totalRevenue - productCost;
      const netProfit = totalRevenue - productCost - totalExpense;
      const balance = netProfit;

      // Calculate Top Sold Products
      const productSalesMap = new Map<string, {
        productId: string;
        name: string;
        quantitySold: number;
        totalRevenue: number;
        totalCost: number;
        profit: number;
      }>();

      filteredVendas.forEach((v: any) => {
        (v.items || []).forEach((item: any) => {
          const key = item.productId || item.name;
          const qty = Number(item.quantity) || 1;
          const price = Number(item.price) || 0;
          const cost = item.cost !== undefined && item.cost !== null ? Number(item.cost) : (productCostMap.get(item.productId) || 0);
          const rev = price * qty;
          const cst = cost * qty;

          const existing = productSalesMap.get(key) || {
            productId: item.productId || "",
            name: item.name || "Produto",
            quantitySold: 0,
            totalRevenue: 0,
            totalCost: 0,
            profit: 0
          };

          existing.quantitySold += qty;
          existing.totalRevenue += rev;
          existing.totalCost += cst;
          existing.profit += (rev - cst);
          productSalesMap.set(key, existing);
        });
      });

      closedOrders.forEach((a: any) => {
        (a.products || []).forEach((p: any) => {
          const key = p.productId || p.name;
          const qty = Number(p.quantity) || 1;
          const price = Number(p.price) || 0;
          const cost = p.cost !== undefined && p.cost !== null ? Number(p.cost) : (productCostMap.get(p.productId) || 0);
          const rev = price * qty;
          const cst = cost * qty;

          const existing = productSalesMap.get(key) || {
            productId: p.productId || "",
            name: p.name || "Peça / Produto",
            quantitySold: 0,
            totalRevenue: 0,
            totalCost: 0,
            profit: 0
          };

          existing.quantitySold += qty;
          existing.totalRevenue += rev;
          existing.totalCost += cst;
          existing.profit += (rev - cst);
          productSalesMap.set(key, existing);
        });
      });

      const topSoldProducts = Array.from(productSalesMap.values()).sort((a, b) => b.quantitySold - a.quantitySold);

      // Calculate Inventory Summary
      let totalStockUnits = 0;
      let totalStockValueCost = 0;
      let totalStockValuePrice = 0;
      let lowStockCount = 0;

      produtos.forEach((p: any) => {
        const stock = Number(p.stock) || 0;
        const cost = Number(p.cost) || 0;
        const price = Number(p.price) || 0;
        const minStock = (p.minStockAlert !== undefined && p.minStockAlert !== null) ? Number(p.minStockAlert) : 5;

        totalStockUnits += stock;
        totalStockValueCost += stock * cost;
        totalStockValuePrice += stock * price;
        if (stock <= minStock) {
          lowStockCount++;
        }
      });

      const inventorySummary = {
        totalProductsCount: produtos.length,
        totalStockUnits,
        totalStockValueCost,
        totalStockValuePrice,
        potentialStockProfit: totalStockValuePrice - totalStockValueCost,
        lowStockCount
      };

      return new Response(JSON.stringify({
        payments: filteredPayments,
        expenses: filteredExpenses,
        closedOrders,
        vendas: filteredVendas,
        topSoldProducts,
        inventorySummary,
        summary: {
          cash: totalCash,
          card: totalCard,
          revenue: totalRevenue,
          expense: totalExpense,
          balance: netProfit,
          productRevenue,
          productCost,
          productGrossProfit,
          grossProfit,
          netProfit
        }
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 4.5 Atendimentos custom POST route
    if (path === "/api/atendimentos" && method === "POST") {
      const configRef = doc(db, "config", "main");
      let nextNum = 1;

      try {
        const configSnap = await getDoc(configRef);
        if (!configSnap.exists()) {
          await safeSetDoc(configRef, {
            nextControlNumber: 2,
            printerConfigured: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            createdBy: "system"
          });
          nextNum = 1;
        } else {
          const configData = configSnap.data() || {};
          nextNum = configData.nextControlNumber || 1;
          await safeSetDoc(configRef, {
            ...configData,
            nextControlNumber: nextNum + 1,
            updatedAt: new Date().toISOString()
          }, { merge: true });
        }
      } catch (err) {
        console.error("Error updating config control number in clientRouter:", err);
      }

      const controlNumber = `OS-${String(nextNum).padStart(4, "0")}`;
      const id = "ate-" + Date.now();
      
      const ficarNaAssistencia = body.ficarNaAssistencia !== undefined ? body.ficarNaAssistencia : true;
      const tipoDocumento = body.tipoDocumento || (ficarNaAssistencia ? "os" : "orcamento");

      const newAtendimento = {
        id,
        controlNumber,
        status: "na_assistencia",
        detailedStatus: ficarNaAssistencia ? "Aguardando Análise" : "Orçamento (Aparelho com o cliente)",
        clienteId: body.clienteId || "",
        item: body.item || "Celular",
        brand: body.brand || "",
        model: body.model || "",
        imei: body.imei || "",
        defeito: body.defeito || "",
        observations: body.observations || "",
        photoUrl: body.photoUrl || "",
        photoUrls: body.photoUrls || [],
        services: body.services || [],
        products: body.products || [],
        entryDate: new Date().toISOString(),
        totalAmount: body.totalAmount || 0,
        tipoDocumento,
        ficarNaAssistencia,
        storageGb: body.storageGb || "",
        senhaDesbloqueio: body.senhaDesbloqueio || "",
        padraoDesbloqueio: body.padraoDesbloqueio || "",
        checklist: body.checklist || {},
        avarias: body.avarias || {},
        assinaturaCliente: body.assinaturaCliente || "",
        termoAceito: body.termoAceito !== undefined ? body.termoAceito : true,
        garantia: body.garantia || "Garantia de 90 dias (3 meses)"
      };

      await safeSetDoc(doc(db, "atendimentos", id), newAtendimento);

      return new Response(JSON.stringify(newAtendimento), {
        status: 201,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 5. Payments finalization route
    if (path === "/api/pagamentos" && method === "POST") {
      const { atendimentoId, totalAmount, receivedAmount, change, method: payMethod, splitPayments, notesFin } = body;

      const atRef = doc(db, "atendimentos", atendimentoId);
      const atSnap = await getDoc(atRef);
      if (!atSnap.exists()) {
        return new Response(JSON.stringify({ message: "Atendimento não encontrado." }), {
          status: 404,
          headers: { "Content-Type": "application/json" }
        });
      }

      const at = getDocData(atSnap);

      // Check if a payment for this atendimento already exists
      const paysSnap = await getDocs(collection(db, "pagamentos"));
      const allPays = getDocsData(paysSnap);
      const existingPay = allPays.find((p: any) => p.atendimentoId === atendimentoId);
      if (existingPay) {
        console.warn(`Payment already exists for atendimento ${atendimentoId}: ${existingPay.id}`);
        if (at.status !== "finalizado" || !at.paymentId) {
          at.status = "finalizado";
          at.exitDate = at.exitDate || existingPay.date || new Date().toISOString();
          at.paymentId = existingPay.id;
          if (notesFin) at.notesFin = notesFin;
          await safeSetDoc(atRef, at);
        }
        return new Response(JSON.stringify({ payment: existingPay, atendimento: at }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      const payId = "pay-" + Date.now();
      const newPayment = {
        id: payId,
        atendimentoId,
        totalAmount,
        receivedAmount,
        change,
        method: payMethod,
        splitPayments: splitPayments || null,
        date: new Date().toISOString()
      };

      await safeSetDoc(doc(db, "pagamentos", payId), newPayment);

      // Update Atendimento
      at.status = "finalizado";
      at.exitDate = new Date().toISOString();
      at.paymentId = payId;
      at.notesFin = notesFin || "";
      await safeSetDoc(atRef, at);

      // Deduct inventory
      const products = at.products || [];
      for (const atProd of products) {
        const prodRef = doc(db, "produtos", atProd.productId);
        const prodSnap = await getDoc(prodRef);
        if (prodSnap.exists()) {
          const p = getDocData(prodSnap);
          p.stock = Math.max(0, (Number(p.stock) || 0) - (Number(atProd.quantity) || 0));
          await setDoc(prodRef, p);
        }
      }

      return new Response(JSON.stringify({ payment: newPayment, atendimento: at }), {
        status: 201,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 5.5 Vendas Directas REST
    if (path === "/api/vendas" && method === "GET") {
      const snap = await getDocs(collection(db, "vendas"));
      const list = getDocsData(snap);
      // Sort sales by date descending
      list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      return new Response(JSON.stringify(list), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path === "/api/vendas" && method === "POST") {
      const { clienteId, clienteName, items, totalAmount, receivedAmount, change, method: payMethod, splitPayments, sellerId, sellerName, observations, garantia } = body;

      if (!items || items.length === 0) {
        return new Response(JSON.stringify({ message: "A venda deve conter pelo menos um item." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      // Check stock
      for (const item of items) {
        const prodRef = doc(db, "produtos", item.productId);
        const prodSnap = await getDoc(prodRef);
        if (!prodSnap.exists()) {
          return new Response(JSON.stringify({ message: `Produto ${item.name} não encontrado.` }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }
        const p = prodSnap.data() as any;
        if ((Number(p.stock) || 0) < Number(item.quantity)) {
          return new Response(JSON.stringify({ message: `Estoque insuficiente para o produto ${item.name}. Disponível: ${p.stock}` }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }
      }

      // Decrement stock for each item sold
      for (const item of items) {
        const prodRef = doc(db, "produtos", item.productId);
        const prodSnap = await getDoc(prodRef);
        if (prodSnap.exists()) {
          const p = { id: prodSnap.id, ...prodSnap.data() } as any;
          p.stock = Math.max(0, (Number(p.stock) || 0) - (Number(item.quantity) || 0));
          await setDoc(prodRef, p);
        }
      }

      const vendaId = "vend-" + Date.now();
      const newVenda = {
        id: vendaId,
        clienteId: clienteId || null,
        clienteName: clienteName || "Consumidor Final",
        items,
        totalAmount,
        receivedAmount,
        change,
        method: payMethod,
        splitPayments: splitPayments || null,
        date: new Date().toISOString(),
        sellerId: sellerId || null,
        sellerName: sellerName || "Balcão",
        observations: observations || "",
        garantia: garantia || "Garantia de 90 dias (3 meses)",
        status: "finalizada"
      };

      // Save venda document
      await setDoc(doc(db, "vendas", vendaId), newVenda);

      // Create matching payment entry so it registers in dashboard statistics, caixa flow, and financial summaries
      const payId = "pay-venda-" + Date.now();
      const newPayment = {
        id: payId,
        vendaId,
        isVendaDirecta: true,
        totalAmount,
        receivedAmount,
        change,
        method: payMethod,
        splitPayments: splitPayments || null,
        date: new Date().toISOString()
      };
      await setDoc(doc(db, "pagamentos", payId), newPayment);

      return new Response(JSON.stringify({ success: true, venda: newVenda, payment: newPayment }), {
        status: 201,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Estorno / Devolução de Venda
    const estornoMatch = path.match(/^\/api\/vendas\/([a-zA-Z0-9_.-]+)\/estorno$/);
    if (estornoMatch && method === "POST") {
      const vendaId = estornoMatch[1];
      const { reason = "Devolução de Mercadoria", returnStock = true, createSangria = true } = body || {};
      const vendaRef = doc(db, "vendas", vendaId);
      const vendaSnap = await getDoc(vendaRef);
      if (!vendaSnap.exists()) {
        return new Response(JSON.stringify({ error: "Venda não encontrada" }), {
          status: 404,
          headers: { "Content-Type": "application/json" }
        });
      }

      const venda = getDocData(vendaSnap);
      if (venda.status === "estornada") {
        return new Response(JSON.stringify({ error: "Esta venda já foi estornada anteriormente." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      // 1. Return stock if requested
      if (returnStock && venda.items && venda.items.length > 0) {
        for (const item of venda.items) {
          if (item.productId) {
            const prodRef = doc(db, "produtos", item.productId);
            const prodSnap = await getDoc(prodRef);
            if (prodSnap.exists()) {
              const p = getDocData(prodSnap);
              const currentStock = Number(p.stock) || 0;
              const returnQty = Number(item.quantity) || 1;
              await setDoc(prodRef, { stock: currentStock + returnQty }, { merge: true });
            }
          }
        }
      }

      // 2. Mark venda as estornada
      const nowIso = new Date().toISOString();
      const updatedVenda = {
        ...venda,
        status: "estornada",
        estornoReason: reason,
        estornoDate: nowIso
      };
      await setDoc(vendaRef, updatedVenda, { merge: true });

      // 3. Create cash outflow / despesa / sangria if requested
      let createdDespesa: any = null;
      if (createSangria) {
        const despId = "d-estorno-" + Date.now();
        createdDespesa = {
          id: despId,
          description: `Estorno/Devolução: ${reason} (Venda #${vendaId})`,
          amount: Number(venda.totalAmount) || 0,
          date: nowIso
        };
        await setDoc(doc(db, "despesas", despId), createdDespesa);
      }

      return new Response(JSON.stringify({
        success: true,
        message: "Venda estornada com sucesso!",
        venda: updatedVenda,
        despesa: createdDespesa
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Delete Venda with optional stock restoration
    const vendaDeleteMatch = path.match(/^\/api\/vendas\/([a-zA-Z0-9_.-]+)$/);
    if (vendaDeleteMatch && method === "DELETE") {
      const vendaId = vendaDeleteMatch[1];
      const { returnStock = true } = body || {};
      const vendaRef = doc(db, "vendas", vendaId);
      const vendaSnap = await getDoc(vendaRef);

      if (vendaSnap.exists()) {
        const venda = getDocData(vendaSnap);
        if (returnStock && venda.status !== "estornada" && venda.items) {
          for (const item of venda.items) {
            if (item.productId) {
              const prodRef = doc(db, "produtos", item.productId);
              const prodSnap = await getDoc(prodRef);
              if (prodSnap.exists()) {
                const p = getDocData(prodSnap);
                const currentStock = Number(p.stock) || 0;
                const returnQty = Number(item.quantity) || 1;
                await setDoc(prodRef, { stock: currentStock + returnQty }, { merge: true });
              }
            }
          }
        }
        await deleteDoc(vendaRef);
      }

      return new Response(JSON.stringify({ success: true, message: "Venda removida com sucesso!" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 5.8 Despesas dedicated routes
    if (path === "/api/despesas" && method === "GET") {
      const snap = await getDocs(collection(db, "despesas"));
      const list = getDocsData(snap);
      list.sort((a, b) => {
        const dateA = a.date ? new Date(a.date).getTime() : 0;
        const dateB = b.date ? new Date(b.date).getTime() : 0;
        return dateB - dateA;
      });
      return new Response(JSON.stringify(list), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path === "/api/despesas" && method === "POST") {
      const id = "des-" + Date.now();
      const newDespesa = {
        id,
        description: String(body.description || "Despesa").trim(),
        amount: Number(body.amount) || 0,
        date: body.date || new Date().toISOString().substring(0, 10)
      };
      await setDoc(doc(db, "despesas", id), newDespesa);
      return new Response(JSON.stringify(newDespesa), {
        status: 201,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path.startsWith("/api/despesas/") && method === "DELETE") {
      const id = path.replace("/api/despesas/", "");
      await deleteDoc(doc(db, "despesas", id));
      return new Response(JSON.stringify({ success: true, id }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Store Users & Employees Management (scoped strictly to store; hides Super Admin from regular stores)
    if (path === "/api/users" && method === "GET") {
      const sessionUser = getCurrentSessionUserClient();
      const requesterEmail = String(sessionUser?.email || auth.currentUser?.email || "").trim().toLowerCase();
      const currentAdminId = String(sessionUser?.id || auth.currentUser?.uid || "");
      const companyId = resolveUserCompanyId(sessionUser || { email: requesterEmail, id: currentAdminId });
      const requesterIsSuperAdmin = isSuperAdminEmail(requesterEmail);
      const requesterIsLtec = LTEC_SHARED_STORE_EMAILS.has(requesterEmail);

      const allUsers = getDocsData(await getDocs(collection(db, "users")));
      const filtered = allUsers.filter(u => {
        const targetEmail = String(u.email || "").trim().toLowerCase();
        const targetCompanyId = resolveUserCompanyId(u);

        if (requesterIsSuperAdmin) {
          if (targetCompanyId !== companyId) return false;
          return u.id === currentAdminId || isSuperAdminEmail(targetEmail) || (u.role !== "admin" && !LTEC_SHARED_STORE_EMAILS.has(targetEmail));
        }

        // Regular store admins (e.g. concertos.ltec / likaos.tomas) NEVER see Super Admin accounts
        if (isProtectedSuperAdminUser(u)) {
          return false;
        }

        const belongsToLtecShared = requesterIsLtec && LTEC_SHARED_STORE_EMAILS.has(targetEmail);
        if (targetCompanyId !== companyId && !belongsToLtecShared) {
          return false;
        }

        return true;
      });

      const dedupMap = new Map<string, any>();
      filtered.forEach(u => {
        const key = String(u.email || u.id).trim().toLowerCase();
        const prev = dedupMap.get(key);
        if (!prev || u.id === currentAdminId) {
          dedupMap.set(key, u);
        }
      });

      const result = Array.from(dedupMap.values()).map(u => sanitizeUser(u));
      result.sort((a, b) => {
        if (a.id === currentAdminId && b.id !== currentAdminId) return -1;
        if (b.id === currentAdminId && a.id !== currentAdminId) return 1;
        if (a.role === "admin" && b.role !== "admin") return -1;
        if (b.role === "admin" && a.role !== "admin") return 1;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path === "/api/users" && method === "POST") {
      const sessionUser = getCurrentSessionUserClient();
      const requesterEmail = String(sessionUser?.email || auth.currentUser?.email || "").trim().toLowerCase();
      const currentAdminId = String(sessionUser?.id || auth.currentUser?.uid || "");
      const companyId = resolveUserCompanyId(sessionUser || { email: requesterEmail, id: currentAdminId });

      const cleanName = String(body?.name || "").trim();
      const emailLower = String(body?.email || "").trim().toLowerCase();
      const rawPassword = String(body?.password || "");

      if (!cleanName || !emailLower || !emailLower.includes("@")) {
        return new Response(JSON.stringify({ error: "Nome e e-mail válido são obrigatórios." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
      if (rawPassword.length < 4) {
        return new Response(JSON.stringify({ error: "A senha do funcionário deve ter pelo menos 4 caracteres." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      const existing = await findUserByEmailClient(emailLower);
      if (existing || LEGACY_MASTER_EMAILS.has(emailLower) || LTEC_SHARED_STORE_EMAILS.has(emailLower)) {
        return new Response(JSON.stringify({ error: "Já existe uma conta cadastrada com este e-mail." }), {
          status: 409,
          headers: { "Content-Type": "application/json" }
        });
      }

      const id = "u-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
      const newUser: any = {
        id,
        companyId,
        createdBy: currentAdminId || "admin",
        name: cleanName,
        email: emailLower,
        password: rawPassword,
        role: "employee",
        status: "ativo",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await safeSetDoc(doc(db, "users", id), newUser);
      return new Response(JSON.stringify(sanitizeUser(newUser)), {
        status: 201,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path.startsWith("/api/users/") && method === "PUT") {
      const id = path.replace("/api/users/", "");
      const userRef = doc(db, "users", id);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        return new Response(JSON.stringify({ error: "Usuário não encontrado." }), {
          status: 404,
          headers: { "Content-Type": "application/json" }
        });
      }
      const existing: any = getDocData(userSnap);
      const sessionUser = getCurrentSessionUserClient();
      const requesterEmail = String(sessionUser?.email || auth.currentUser?.email || "").trim().toLowerCase();
      const currentAdminId = String(sessionUser?.id || auth.currentUser?.uid || "");
      const requesterCompanyId = resolveUserCompanyId(sessionUser || { email: requesterEmail, id: currentAdminId });
      const targetCompanyId = resolveUserCompanyId(existing);
      const existingEmailLower = String(existing.email || "").trim().toLowerCase();

      const sharedLtecAccess =
        LTEC_SHARED_STORE_EMAILS.has(requesterEmail) &&
        LTEC_SHARED_STORE_EMAILS.has(existingEmailLower);

      if (!isSuperAdminEmail(requesterEmail) && targetCompanyId !== requesterCompanyId && !sharedLtecAccess) {
        return new Response(JSON.stringify({ error: "Acesso negado." }), {
          status: 403,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (existing.id !== currentAdminId && isProtectedSuperAdminUser(existing) && !isSuperAdminEmail(requesterEmail)) {
        return new Response(JSON.stringify({ error: "Não é permitido alterar a conta do Administrador Supremo." }), {
          status: 403,
          headers: { "Content-Type": "application/json" }
        });
      }

      const nextEmail = body?.email ? String(body.email).trim().toLowerCase() : existing.email;
      if (nextEmail !== existingEmailLower) {
        const collision = await findUserByEmailClient(nextEmail);
        if (collision && collision.id !== id) {
          return new Response(JSON.stringify({ error: "Este e-mail já está em uso por outra conta." }), {
            status: 409,
            headers: { "Content-Type": "application/json" }
          });
        }
      }

      const updated: any = {
        ...existing,
        companyId: targetCompanyId,
        name: body?.name ? String(body.name).trim() : existing.name,
        email: nextEmail,
        role: existing.id === currentAdminId || existing.role === "admin"
          ? "admin"
          : (body?.role === "employee" ? "employee" : existing.role),
        updatedAt: new Date().toISOString()
      };

      if (body?.password && String(body.password).length > 0) {
        if (String(body.password).length < 4) {
          return new Response(JSON.stringify({ error: "A nova senha deve ter pelo menos 4 caracteres." }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }
        updated.password = String(body.password);
      }

      await safeSetDoc(userRef, updated, { merge: true });
      return new Response(JSON.stringify(sanitizeUser({ ...updated, id })), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (path.startsWith("/api/users/") && method === "DELETE") {
      const id = path.replace("/api/users/", "");
      const sessionUser = getCurrentSessionUserClient();
      const currentAdminId = String(sessionUser?.id || auth.currentUser?.uid || "");
      if (id === "u-1" || id === "u-admin-master") {
        return new Response(JSON.stringify({ error: "O Administrador padrão não pode ser excluído!" }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
      if (id === currentAdminId) {
        return new Response(JSON.stringify({ error: "Você não pode excluir sua própria conta enquanto estiver conectado." }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
      const userRef = doc(db, "users", id);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        return new Response(JSON.stringify({ error: "Usuário não encontrado." }), {
          status: 404,
          headers: { "Content-Type": "application/json" }
        });
      }
      const existing: any = getDocData(userSnap);
      if (isProtectedSuperAdminUser(existing)) {
        return new Response(JSON.stringify({ error: "A conta do Administrador principal não pode ser excluída!" }), {
          status: 403,
          headers: { "Content-Type": "application/json" }
        });
      }
      if (existing.role === "admin") {
        return new Response(JSON.stringify({ error: "Não é permitido excluir contas de administrador!" }), {
          status: 403,
          headers: { "Content-Type": "application/json" }
        });
      }
      await deleteDoc(userRef);
      return new Response(JSON.stringify({ success: true, id }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    const match = path.match(/^\/api\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_.-]+))?$/);
    if (match) {
      const collectionName = match[1];
      const docId = match[2];

      // GET Collection or Doc
      if (method === "GET") {
        if (docId) {
          const docSnap = await getDoc(doc(db, collectionName, docId));
          if (!docSnap.exists()) {
            return new Response(JSON.stringify({ message: "Documento não encontrado" }), {
              status: 404,
              headers: { "Content-Type": "application/json" }
            });
          }
          return new Response(JSON.stringify(getDocData(docSnap)), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        } else {
          const snap = await getDocs(collection(db, collectionName));
          const data = getDocsData(snap);
          return new Response(JSON.stringify(data), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
      }

      // POST Create document
      if (method === "POST") {
        const newId = body.id || `${collectionName.slice(0, 3)}-${Date.now()}`;
        const finalData = { ...body, id: newId };
        await safeSetDoc(doc(db, collectionName, newId), finalData);
        return new Response(JSON.stringify(finalData), {
          status: 201,
          headers: { "Content-Type": "application/json" }
        });
      }

      // PUT Update document
      if (method === "PUT" && docId) {
        const docRef = doc(db, collectionName, docId);
        await safeSetDoc(docRef, body, { merge: true });
        return new Response(JSON.stringify({ id: docId, ...body }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      // DELETE document
      if (method === "DELETE" && docId) {
        const docRef = doc(db, collectionName, docId);
        await deleteDoc(docRef);
        return new Response(JSON.stringify({ success: true, id: docId }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    // Path not handled
    return new Response(JSON.stringify({ error: `Not Found: ${path}` }), {
      status: 404,
      headers: { "Content-Type": "application/json" }
    });
  } catch (err: any) {
    console.error("Client router error:", err);
    return new Response(JSON.stringify({ error: err.message || String(err) }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}
