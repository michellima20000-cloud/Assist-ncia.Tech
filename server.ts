import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { createServer as createViteServer } from "vite";
import { fileURLToPath } from "url";
import { initializeApp } from "firebase/app";
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  runTransaction,
  query,
  where,
  limit,
  Timestamp,
  Firestore
} from "firebase/firestore";

// Define path resolution using process.cwd() as needed

const PORT = 3000;
const DB_FILE = path.join(process.cwd(), "database.json");
const DEFAULT_COMPANY_ID = "comp-principal";
const SUPER_ADMIN_EMAILS = new Set(["michel.lima20000@gmail.com"]);
const LEGACY_MASTER_EMAILS = new Set([
  "michel.lima20000@gmail.com",
  "admin@minhaassistencia.com",
  "concertos.ltec@gmail.com",
  "conserto.itec@gmail.com",
  "likaos.tomas@gmail.com"
]);
function deriveStableSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  try {
    const rawCfg = fs.readFileSync(path.join(process.cwd(), "firebase-applet-config.json"), "utf8");
    const cfg = JSON.parse(rawCfg);
    return crypto
      .createHash("sha256")
      .update(`minha-assistencia-session:${cfg.projectId || ""}:${cfg.apiKey || ""}:${cfg.appId || ""}`)
      .digest("hex");
  } catch {
    return crypto.createHash("sha256").update(`minha-assistencia-session:${process.cwd()}`).digest("hex");
  }
}
const SESSION_SECRET = deriveStableSessionSecret();

// Define interface for local database types
import {
  User,
  Cliente,
  Atendimento,
  Servico,
  Produto,
  Despesa,
  Convenio,
  Agendamento,
  Pagamento,
  Marca,
  Item,
  Venda,
  VendaItem,
  Checklist,
  BillingConfig
} from "./src/types.ts";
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
} from "./src/lib/dateUtils.ts";

// Initialize Firebase Client SDK with configuration from firebase-applet-config.json
const configPath = path.join(process.cwd(), "firebase-applet-config.json");
let db: Firestore;

async function initFirebase() {
  try {
    const configContent = fs.readFileSync(configPath, "utf8");
    const fbConfig = JSON.parse(configContent);
    
    const app = initializeApp(fbConfig);
    const dbId = fbConfig.firestoreDatabaseId;
    db = (dbId && dbId !== "(default)") 
      ? initializeFirestore(app, { localCache: memoryLocalCache() }, dbId) 
      : initializeFirestore(app, { localCache: memoryLocalCache() });
    console.log(`Firebase Client SDK initialized successfully with database ID: ${dbId || "(default)"}`);
  } catch (error) {
    console.error("Failed to initialize Firebase:", error);
    process.exit(1);
  }
}

// Convert native types to Firestore compatible format
function convertToFirestore(obj: any): any {
  if (obj === null) return null;
  if (obj === undefined) return null;
  if (obj instanceof Date) return Timestamp.fromDate(obj);
  
  if (typeof obj === "string") {
    // Matches full ISO timestamp dates (not simple date string "YYYY-MM-DD")
    const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
    if (isoPattern.test(obj)) {
      const parsedDate = new Date(obj);
      if (!isNaN(parsedDate.getTime())) {
        return Timestamp.fromDate(parsedDate);
      }
    }
    return obj;
  }
  
  if (Array.isArray(obj)) {
    return obj.map(item => convertToFirestore(item)).filter(item => item !== undefined);
  }
  
  if (typeof obj === "object") {
    const result: any = {};
    for (const key of Object.keys(obj)) {
      if (obj[key] === undefined) {
        continue;
      }
      if (key === "time") {
        result[key] = obj[key];
      } else {
        const val = convertToFirestore(obj[key]);
        if (val !== undefined) {
          result[key] = val;
        }
      }
    }
    return result;
  }
  
  return obj;
}

// Convert Firestore types back to clean API format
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
    const result: any = {};
    for (const key of Object.keys(obj)) {
      result[key] = convertFromFirestore(obj[key]);
    }
    return result;
  }
  
  return obj;
}

// Helper methods to operate Firestore collections
async function getCollection<T>(collectionName: string): Promise<T[]> {
  const colRef = collection(db, collectionName);
  const snapshot = await getDocs(colRef);
  const list: any[] = [];
  snapshot.forEach(docSnap => {
    list.push(convertFromFirestore({ id: docSnap.id, ...docSnap.data() }));
  });
  return list;
}

// Multi-tenant & Auth helpers
function isSuperAdminEmail(email?: string | null): boolean {
  return SUPER_ADMIN_EMAILS.has(String(email || "").trim().toLowerCase());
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

  if (explicitCompanyId) {
    return explicitCompanyId;
  }

  if (
    isSuperAdminEmail(emailLower) ||
    LEGACY_MASTER_EMAILS.has(emailLower) ||
    userData.id === "u-1" ||
    userData.id === "u-admin-master"
  ) {
    return DEFAULT_COMPANY_ID;
  }

  // Separate non-master legacy admins into their own isolated tenant automatically
  if (userData.role === "admin" && userData.id) {
    return `comp-legacy-${userData.id}`;
  }

  return DEFAULT_COMPANY_ID;
}

function belongsToCompany(docData: any, companyId: string): boolean {
  return resolveEffectiveCompanyId(docData) === companyId;
}

function getConfigDocId(baseKey: string, companyId: string): string {
  return companyId === DEFAULT_COMPANY_ID ? baseKey : `${baseKey}__${companyId}`;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyPassword(password: string, userData: any, emailLower: string): boolean {
  if (!password) return false;
  if (userData?.passwordHash && typeof userData.passwordHash === "string" && userData.passwordHash.startsWith("scrypt:")) {
    const parts = userData.passwordHash.split(":");
    if (parts.length === 3) {
      const [, salt, storedHex] = parts;
      const derivedBuf = crypto.scryptSync(password, salt, 64);
      const storedBuf = Buffer.from(storedHex, "hex");
      if (derivedBuf.length === storedBuf.length && crypto.timingSafeEqual(derivedBuf, storedBuf)) {
        return true;
      }
      return false;
    }
  }
  if (userData?.password !== undefined && userData?.password !== null && String(userData.password).length > 0) {
    if (safeEqualStrings(String(password), String(userData.password))) {
      return true;
    }
  }
  // Legacy fallback ONLY for untouched legacy master emails without passwordHash
  if (LEGACY_MASTER_EMAILS.has(emailLower) && !userData?.passwordHash) {
    return safeEqualStrings(password, "admin") || safeEqualStrings(password, "88122526Mi@#$");
  }
  return false;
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

interface AuthUserContext {
  id: string;
  email: string;
  name: string;
  role: "admin" | "employee";
  companyId: string;
  isSuperAdmin: boolean;
  expiresAt?: string | null;
  expiresDate?: string | null;
  daysRemaining?: number | null;
  lastPaymentDateStr?: string | null;
  lastPaymentAmount?: number | null;
  monthlyAmount?: number | null;
  paymentNotice?: any;
}

const DEFAULT_BILLING_CONFIG: BillingConfig = {
  pixKey: "michel.lima20000@gmail.com",
  pixKeyType: "email",
  receiverName: "Michel Lima",
  receiverCity: "SAO PAULO",
  defaultMonthlyAmount: 60,
  reminderDays: 5,
  whatsapp: "",
  instructions: "Realize o pagamento via PIX para manter o acesso ativo sem interrupções."
};

async function getSuperAdminBillingConfig(): Promise<BillingConfig> {
  try {
    const docData = await getDocument<any>("config", "super_admin_billing");
    if (!docData) return { ...DEFAULT_BILLING_CONFIG };
    return {
      pixKey: String(docData.pixKey || DEFAULT_BILLING_CONFIG.pixKey).trim(),
      pixKeyType: docData.pixKeyType || DEFAULT_BILLING_CONFIG.pixKeyType,
      receiverName: String(docData.receiverName || DEFAULT_BILLING_CONFIG.receiverName).trim(),
      receiverCity: String(docData.receiverCity || DEFAULT_BILLING_CONFIG.receiverCity).trim(),
      defaultMonthlyAmount: Number(docData.defaultMonthlyAmount) > 0 ? Number(docData.defaultMonthlyAmount) : DEFAULT_BILLING_CONFIG.defaultMonthlyAmount,
      reminderDays: Math.max(1, Math.min(30, Number(docData.reminderDays) || 5)),
      whatsapp: String(docData.whatsapp || "").trim(),
      instructions: String(docData.instructions || DEFAULT_BILLING_CONFIG.instructions).trim(),
      updatedAt: docData.updatedAt || undefined
    };
  } catch {
    return { ...DEFAULT_BILLING_CONFIG };
  }
}

function resolveAccountMonthlyAmount(userData: any, companyData?: any, ownerAdminData?: any, defaultAmt: number = 60): number {
  const candidates = [
    userData?.monthlyAmount,
    companyData?.monthlyAmount,
    ownerAdminData?.monthlyAmount,
    userData?.lastPaymentAmount,
    companyData?.lastPaymentAmount,
    ownerAdminData?.lastPaymentAmount
  ];
  for (const c of candidates) {
    const num = Number(c);
    if (c !== null && c !== undefined && isFinite(num) && num > 0) {
      return Math.round(num * 100) / 100;
    }
  }
  return Math.round((Number(defaultAmt) || 60) * 100) / 100;
}

async function buildBillingPayload(userData: any, companyData?: any, ownerAdminData?: any) {
  const cfg = await getSuperAdminBillingConfig();
  const access = evaluateUserAccess(userData, companyData, ownerAdminData);
  const amount = resolveAccountMonthlyAmount(userData, companyData, ownerAdminData, cfg.defaultMonthlyAmount);
  const lastPayStr =
    userData?.lastPaymentDateStr ||
    companyData?.lastPaymentDateStr ||
    extractCalendarDateStr(userData?.lastPaymentDate || companyData?.lastPaymentDate) ||
    null;
  const notice = userData?.paymentNotice || companyData?.paymentNotice || ownerAdminData?.paymentNotice || null;

  return {
    userId: userData?.id,
    email: String(userData?.email || "").trim().toLowerCase(),
    name: userData?.name || "",
    companyName: userData?.companyName || companyData?.name || "Sua Assistência",
    expiresAt: access.expiresAt ?? null,
    expiresDate: access.expiresDate ?? null,
    daysRemaining: access.daysRemaining ?? null,
    isExpired: Boolean(access.expired),
    lastPaymentDateStr: lastPayStr,
    monthlyAmount: amount,
    amount,
    paymentNotice: notice,
    pixKey: cfg.pixKey,
    pixKeyType: cfg.pixKeyType,
    receiverName: cfg.receiverName,
    receiverCity: cfg.receiverCity,
    defaultMonthlyAmount: cfg.defaultMonthlyAmount,
    reminderDays: cfg.reminderDays,
    whatsapp: cfg.whatsapp || "",
    instructions: cfg.instructions || ""
  };
}

interface AuthenticatedRequest extends express.Request {
  authUser?: AuthUserContext;
}

function signSessionToken(user: { id: string; email: string; name?: string; role: string; companyId: string; isSuperAdmin?: boolean }): string {
  const emailLower = String(user.email || "").trim().toLowerCase();
  const payload = {
    id: user.id,
    email: emailLower,
    name: user.name || "",
    role: user.role === "admin" ? "admin" : "employee",
    companyId: user.companyId || DEFAULT_COMPANY_ID,
    isSuperAdmin: Boolean(user.isSuperAdmin || isSuperAdminEmail(emailLower)),
    iat: Date.now(),
    exp: Date.now() + 365 * 24 * 60 * 60 * 1000
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

function verifySessionToken(token: string): AuthUserContext | null {
  try {
    if (!token || !token.includes(".")) return null;
    const [encodedPayload, sig] = token.split(".");
    if (!encodedPayload || !sig) return null;
    const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(encodedPayload).digest("base64url");
    if (!safeEqualStrings(sig, expectedSig)) return null;
    const parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    if (!parsed || !parsed.id || !parsed.exp || Date.now() > parsed.exp) return null;
    const emailLower = String(parsed.email || "").toLowerCase();
    return {
      id: String(parsed.id),
      email: emailLower,
      name: String(parsed.name || ""),
      role: parsed.role === "admin" ? "admin" : "employee",
      companyId: String(parsed.companyId || DEFAULT_COMPANY_ID),
      isSuperAdmin: isSuperAdminEmail(emailLower)
    };
  } catch {
    return null;
  }
}

async function authenticateRequest(req: AuthenticatedRequest): Promise<AuthUserContext | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  const tokenUser = verifySessionToken(token);
  if (!tokenUser) return null;

  if (tokenUser.id === "u-admin-master" && LEGACY_MASTER_EMAILS.has(tokenUser.email)) {
    return {
      ...tokenUser,
      isSuperAdmin: isSuperAdminEmail(tokenUser.email)
    };
  }

  const dbUser = await getDocument<any>("users", tokenUser.id);
  if (!dbUser) return null;

  const emailLower = String(dbUser.email || tokenUser.email).trim().toLowerCase();
  const userCompanyId = resolveUserCompanyId(dbUser);
  const companyDoc = userCompanyId !== DEFAULT_COMPANY_ID ? await getDocument<any>("companies", userCompanyId) : null;

  let ownerAdminDoc: any = null;
  if (dbUser.role !== "admin") {
    const allUsers = await getCollection<any>("users");
    if (dbUser.createdBy) {
      ownerAdminDoc = allUsers.find(u => u.id === dbUser.createdBy && u.role === "admin") || null;
    } else if (userCompanyId !== DEFAULT_COMPANY_ID) {
      ownerAdminDoc = allUsers.find(u => resolveUserCompanyId(u) === userCompanyId && u.role === "admin") || null;
    }
  }

  const access = evaluateUserAccess(dbUser, companyDoc, ownerAdminDoc);
  if (!access.allowed) {
    return null;
  }

  const effectiveRole: "admin" | "employee" =
    dbUser.role === "admin" || LEGACY_MASTER_EMAILS.has(emailLower) ? "admin" : "employee";

  const lastPayStr =
    dbUser.lastPaymentDateStr ||
    companyDoc?.lastPaymentDateStr ||
    extractCalendarDateStr(dbUser.lastPaymentDate || companyDoc?.lastPaymentDate) ||
    null;

  return {
    id: dbUser.id,
    email: emailLower,
    name: dbUser.name || tokenUser.name,
    role: effectiveRole,
    companyId: userCompanyId,
    isSuperAdmin: isSuperAdminEmail(emailLower),
    expiresAt: access.expiresAt ?? null,
    expiresDate: access.expiresDate ?? null,
    daysRemaining: access.daysRemaining ?? null,
    lastPaymentDateStr: lastPayStr,
    lastPaymentAmount: dbUser.lastPaymentAmount ?? companyDoc?.lastPaymentAmount ?? null,
    monthlyAmount: dbUser.monthlyAmount ?? companyDoc?.monthlyAmount ?? dbUser.lastPaymentAmount ?? companyDoc?.lastPaymentAmount ?? null,
    paymentNotice: dbUser.paymentNotice ?? companyDoc?.paymentNotice ?? ownerAdminDoc?.paymentNotice ?? null
  };
}

async function requireAuth(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  try {
    const authUser = await authenticateRequest(req);
    if (!authUser) {
      return res.status(401).json({ message: "Sessão expirada, conta inativa ou não autenticada. Faça login novamente." });
    }
    req.authUser = authUser;
    next();
  } catch (err: any) {
    return res.status(401).json({ message: "Falha na autenticação." });
  }
}

function requireAdmin(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  if (!req.authUser) {
    return res.status(401).json({ message: "Não autenticado." });
  }
  if (req.authUser.role !== "admin") {
    return res.status(403).json({ message: "Acesso restrito a administradores." });
  }
  next();
}

function requireSuperAdmin(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  if (!req.authUser) {
    return res.status(401).json({ message: "Não autenticado." });
  }
  if (!req.authUser.isSuperAdmin) {
    return res.status(403).json({ message: "Acesso exclusivo ao Administrador Supremo." });
  }
  next();
}

async function getCollectionForCompany<T>(collectionName: string, companyId: string): Promise<T[]> {
  const all = await getCollection<T>(collectionName);
  return all.filter((item: any) => belongsToCompany(item, companyId));
}

async function findUserByEmail(emailLower: string): Promise<any | null> {
  const colRef = collection(db, "users");
  const q = query(colRef, where("email", "==", emailLower), limit(1));
  const snapshot = await getDocs(q);
  if (!snapshot.empty) {
    const d = snapshot.docs[0];
    return convertFromFirestore({ id: d.id, ...d.data() });
  }
  // Fallback case-insensitive search for legacy records
  const allUsers = await getCollection<any>("users");
  return allUsers.find(u => String(u.email || "").trim().toLowerCase() === emailLower) || null;
}

async function getDocument<T>(collectionName: string, docId: string): Promise<T | null> {
  const docRef = doc(db, collectionName, docId);
  const docSnap = await getDoc(docRef);
  if (!docSnap.exists()) return null;
  return convertFromFirestore({ id: docSnap.id, ...docSnap.data() }) as T;
}

async function setDocument(collectionName: string, docId: string, data: any): Promise<void> {
  const docRef = doc(db, collectionName, docId);
  const docSnap = await getDoc(docRef);
  
  const now = Timestamp.now();
  const rawData = { ...data };
  
  // Clean id to prevent storing redundant field
  delete rawData.id;
  
  const payload = convertToFirestore(rawData);
  if (!docSnap.exists()) {
    payload.createdAt = now;
  }
  payload.updatedAt = now;
  if (!payload.createdBy) {
    payload.createdBy = "u-1";
  }
  
  await setDoc(docRef, payload, { merge: true });
}

async function deleteDocument(collectionName: string, docId: string): Promise<void> {
  const docRef = doc(db, collectionName, docId);
  await deleteDoc(docRef);
}

// Seed local database.json data to Firestore if it's empty
async function seedDatabase() {
  try {
    const configRef = doc(db, "config", "main");
    const configSnap = await getDoc(configRef);
    
    if (configSnap.exists() && configSnap.data()?.hasBeenCleared) {
      console.log("Database has been cleared/reset for real usage. Skipping seeding.");
      return;
    }

    if (!configSnap.exists()) {
      console.log("Firestore main config not found. Creating default config...");
      await setDoc(configRef, convertToFirestore({
        nextControlNumber: 3,
        printerConfigured: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system"
      }));
    }

    // Comprehensive default data for automatic seeding if collections are empty
    const defaultData: { [key: string]: any[] } = {
      itens: [
        { id: "item-1", name: "Celular" },
        { id: "item-2", name: "Notebook" },
        { id: "item-3", name: "Tablet" },
        { id: "item-4", name: "Televisor" },
        { id: "item-5", name: "Console de Videogame" },
        { id: "item-6", name: "Smartwatch" },
        { id: "item-7", name: "Monitor" },
        { id: "item-8", name: "Caixa de Som Bluetooth" }
      ],
      marcas: [
        { id: "marca-1", name: "Samsung" },
        { id: "marca-2", name: "Apple" },
        { id: "marca-3", name: "Motorola" },
        { id: "marca-4", name: "Xiaomi" },
        { id: "marca-5", name: "LG" },
        { id: "marca-6", name: "Dell" },
        { id: "marca-7", name: "Lenovo" },
        { id: "marca-8", name: "Asus" },
        { id: "marca-9", name: "Acer" },
        { id: "marca-10", name: "JBL" }
      ],
      servicos: [
        { id: "srv-1", name: "Troca de Tela / Display", price: 280.00 },
        { id: "srv-2", name: "Troca de Bateria", price: 140.00 },
        { id: "srv-3", name: "Desoxidação / Limpeza Química", price: 180.00 },
        { id: "srv-4", name: "Reparo de Conector de Carga", price: 120.00 },
        { id: "srv-5", name: "Formatação e Reinstalação de OS", price: 90.00 },
        { id: "srv-6", name: "Reparo de Placa-Mãe / Solda BGA", price: 450.00 },
        { id: "srv-7", name: "Limpeza Física + Pasta Térmica", price: 150.00 },
        { id: "srv-8", name: "Recuperação de Carcaça/Dobradiça", price: 200.00 }
      ],
      produtos: [
        { id: "prod-1", name: "Película de Vidro 3D", price: 30.00, cost: 8.00, stock: 85, category: "Películas", code: "PEL-3D" },
        { id: "prod-2", name: "Carregador Turbo 20W USB-C", price: 75.00, cost: 22.00, stock: 40, category: "Carregadores", code: "CAR-20W" },
        { id: "prod-3", name: "Cabo Reforçado USB-C 1.5m", price: 45.00, cost: 12.00, stock: 60, category: "Cabos", code: "CAB-USBC" },
        { id: "prod-4", name: "Bateria Compatível iPhone 11", price: 190.00, cost: 70.00, stock: 15, category: "Baterias", code: "BAT-IPH11" },
        { id: "prod-5", name: "SSD SATA III 480GB", price: 260.00, cost: 130.00, stock: 20, category: "Armazenamento", code: "SSD-480GB" },
        { id: "prod-6", name: "Fone de Ouvido com Fio Stereo", price: 35.00, cost: 10.00, stock: 35, category: "Acessórios", code: "FON-STEREO" }
      ],
      convenios: [
        { id: "conv-1", name: "Sem Convênio (Padrão)", discountPercent: 0 },
        { id: "conv-2", name: "Parceria Empresa (10% de Desconto)", discountPercent: 10 },
        { id: "conv-3", name: "Cliente VIP / Frequente (15% de Desconto)", discountPercent: 15 },
        { id: "conv-4", name: "Desconto Amigo (20% de Desconto)", discountPercent: 20 }
      ],
      clientes: [
        { id: "cli-1", name: "José de Souza", phone: "(11) 99999-8888", cpf: "111.222.333-44", email: "jose.souza@gmail.com", address: "Av. Paulista, 1000", city: "São Paulo", notes: "Cliente antigo." },
        { id: "cli-2", name: "Maria Helena Silva", phone: "(21) 98888-7777", cpf: "222.333.444-55", email: "maria.silva@hotmail.com", address: "Rua Copacabana, 500", city: "Rio de Janeiro", notes: "Contato por WhatsApp." },
        { id: "cli-3", name: "Carlos Eduardo Santos", phone: "(31) 97777-6666", cpf: "333.444.555-66", email: "cadu.santos@yahoo.com.br", address: "Av. Afonso Pena, 1200", city: "Belo Horizonte", notes: "Sempre pede desconto." }
      ]
    };

    // Check if we also have seed data in database.json to merge or prioritize
    let localDb: any = {};
    if (fs.existsSync(DB_FILE)) {
      try {
        const fileData = fs.readFileSync(DB_FILE, "utf8");
        localDb = JSON.parse(fileData);
        console.log("Loaded custom database.json for additional seed data");
      } catch (e) {
        console.warn("Could not parse database.json:", e);
      }
    }

    const collectionsToSeed = [
      "clientes",
      "marcas",
      "itens",
      "servicos",
      "produtos",
      "convenios"
    ];

    for (const col of collectionsToSeed) {
      const colRef = collection(db, col);
      const snap = await getDocs(query(colRef, limit(1)));
      
      // If collection is completely empty, seed it
      if (snap.empty) {
        // Use custom localDb data if available, otherwise fallback to our beautiful defaults
        const itemsToSeed = (localDb[col] && localDb[col].length > 0) 
          ? localDb[col] 
          : (defaultData[col] || []);
        
        console.log(`Collection '${col}' is empty. Seeding with ${itemsToSeed.length} default items...`);
        
        for (const item of itemsToSeed) {
          const docId = item.id;
          if (docId) {
            const itemRef = doc(db, col, docId);
            await setDoc(itemRef, convertToFirestore({
              ...item,
              createdAt: item.createdAt || new Date().toISOString(),
              updatedAt: item.updatedAt || new Date().toISOString(),
              createdBy: item.createdBy || "system"
            }));
          }
        }
      } else {
        console.log(`Collection '${col}' already has data. Skipping seed.`);
      }
    }
    
    console.log("Database seeding verification completed successfully.");
  } catch (error) {
    console.error("Error seeding database:", error);
  }
}

async function startServer() {
  // Initialize Firebase dynamically first
  await initFirebase();

  const app = express();

  // Custom CORS middleware to allow Vercel and external domains to communicate with this backend
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    } else {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");
    res.setHeader("Access-Control-Allow-Credentials", "true");

    // Handle OPTIONS preflight requests
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  });

  // Increase payload limit for base64 uploads
  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ limit: "20mb", extended: true }));

  // Seed DB on start
  await seedDatabase();

  // --- API ROUTES ---

  // Get public firebase configuration
  app.get("/api/config/firebase", (req, res) => {
    try {
      const configContent = fs.readFileSync(configPath, "utf8");
      res.json(JSON.parse(configContent));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Register new independent store account (Multi-tenant; starts pendente awaiting Super Admin activation)
  app.post("/api/auth/register", async (req, res) => {
    try {
      const { name, companyName, email, password, phone } = req.body || {};
      const emailLower = String(email || "").trim().toLowerCase();
      const cleanName = String(name || "").trim();
      const cleanPassword = String(password || "");
      const cleanPhone = String(phone || "").trim();

      if (!emailLower || !emailLower.includes("@") || !emailLower.includes(".")) {
        return res.status(400).json({ message: "Informe um e-mail válido." });
      }
      if (cleanPassword.length < 6) {
        return res.status(400).json({ message: "A senha deve ter pelo menos 6 caracteres." });
      }

      const existing = await findUserByEmail(emailLower);
      if (existing || LEGACY_MASTER_EMAILS.has(emailLower)) {
        return res.status(409).json({ message: "Este e-mail já está cadastrado. Faça login para acessar sua conta." });
      }

      const nowIso = new Date().toISOString();
      const companyId = "comp-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex");
      const userId = "u-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex");
      const displayName = cleanName || emailLower.split("@")[0];
      const storeName = String(companyName || "").trim() || `Assistência de ${displayName}`;

      const companyDoc = {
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
      };
      await setDoc(doc(db, "companies", companyId), convertToFirestore(companyDoc));

      const newUserDoc: any = {
        id: userId,
        name: displayName,
        email: emailLower,
        phone: cleanPhone,
        passwordHash: hashPassword(cleanPassword),
        role: "admin",
        status: "pendente",
        expiresAt: null,
        companyId,
        companyName: storeName,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: userId
      };
      await setDoc(doc(db, "users", userId), convertToFirestore(newUserDoc));

      // Initialize isolated per-tenant config so it starts clean at OS-0001
      await setDoc(doc(db, "config", getConfigDocId("main", companyId)), convertToFirestore({
        nextControlNumber: 1,
        printerConfigured: false,
        hasBeenCleared: true,
        companyId,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: userId
      }));

      await setDoc(doc(db, "config", getConfigDocId("theme", companyId)), convertToFirestore({
        mode: "light",
        primaryColor: "#1E88E5",
        headerColor: "#1E88E5",
        headerStyle: "primary",
        cardContrast: "normal",
        companyName: storeName,
        logoUrl: "",
        showLogoInHeader: true,
        showLogoAsBackground: true,
        backgroundLogoOpacity: 0.07,
        companyId,
        updatedAt: nowIso
      }));

      return res.status(201).json({
        pendingApproval: true,
        user: sanitizeUser(newUserDoc),
        message: "Conta cadastrada com sucesso! Aguardando liberação e ativação do acesso pelo Administrador Principal após pagamento."
      });
    } catch (error: any) {
      console.error("Register error:", error);
      return res.status(500).json({ message: "Erro ao criar conta.", error: error.message });
    }
  });

  // Handle Firebase authenticated session (Google Sign-In or Firebase Email/Password)
  app.post("/api/auth/firebase-login", async (req, res) => {
    try {
      const { email, name, uid, idToken, companyName, phone } = req.body || {};
      if (!email) {
        return res.status(400).json({ message: "E-mail é obrigatório." });
      }

      const emailLower = String(email).trim().toLowerCase();

      // Verify Firebase idToken with Firebase Auth REST API when provided
      if (idToken) {
        try {
          const fbConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
          if (fbConfig?.apiKey) {
            const verifyRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${fbConfig.apiKey}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ idToken })
            });
            if (!verifyRes.ok) {
              return res.status(401).json({ message: "Token de autenticação inválido." });
            }
            const verifyData: any = await verifyRes.json();
            const fbAccount = verifyData?.users?.[0];
            if (!fbAccount || String(fbAccount.email || "").toLowerCase() !== emailLower) {
              return res.status(401).json({ message: "Credencial Firebase não corresponde ao e-mail informado." });
            }
          }
        } catch (verifyErr) {
          console.warn("Could not verify Firebase idToken remotely:", verifyErr);
        }
      }

      let existingUser = await findUserByEmail(emailLower);
      if (!existingUser && uid) {
        existingUser = await getDocument<any>("users", String(uid));
      }

      let userToReturn: any = null;

      if (!existingUser) {
        const nowIso = new Date().toISOString();
        const isLegacyMaster = LEGACY_MASTER_EMAILS.has(emailLower);
        const companyId = isLegacyMaster
          ? DEFAULT_COMPANY_ID
          : "comp-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex");
        const docId = String(uid || ("u-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex")));
        const displayName = String(name || "").trim() || emailLower.split("@")[0];
        const storeName = String(companyName || "").trim() || `Assistência de ${displayName}`;
        const initialStatus = isLegacyMaster ? "ativo" : "pendente";

        if (!isLegacyMaster) {
          await setDoc(doc(db, "companies", companyId), convertToFirestore({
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
          }));

          await setDoc(doc(db, "config", getConfigDocId("main", companyId)), convertToFirestore({
            nextControlNumber: 1,
            printerConfigured: false,
            hasBeenCleared: true,
            companyId,
            createdAt: nowIso,
            updatedAt: nowIso,
            createdBy: docId
          }));

          await setDoc(doc(db, "config", getConfigDocId("theme", companyId)), convertToFirestore({
            mode: "light",
            primaryColor: "#1E88E5",
            headerColor: "#1E88E5",
            headerStyle: "primary",
            cardContrast: "normal",
            companyName: storeName,
            logoUrl: "",
            showLogoInHeader: true,
            showLogoAsBackground: true,
            backgroundLogoOpacity: 0.07,
            companyId,
            updatedAt: nowIso
          }));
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

        await setDoc(doc(db, "users", docId), convertToFirestore(newUser));
        if (!isLegacyMaster) {
          return res.status(403).json({
            pendingApproval: true,
            message: "Conta registrada com sucesso! Aguardando liberação e ativação pelo Administrador Principal após pagamento."
          });
        }
        userToReturn = sanitizeUser(newUser);
      } else {
        const userCompanyId = resolveUserCompanyId(existingUser);
        const companyDoc = userCompanyId !== DEFAULT_COMPANY_ID ? await getDocument<any>("companies", userCompanyId) : null;
        let ownerAdminDoc: any = null;
        if (existingUser.role !== "admin") {
          const allUsers = await getCollection<any>("users");
          if (existingUser.createdBy) {
            ownerAdminDoc = allUsers.find(u => u.id === existingUser.createdBy && u.role === "admin") || null;
          } else if (userCompanyId !== DEFAULT_COMPANY_ID) {
            ownerAdminDoc = allUsers.find(u => resolveUserCompanyId(u) === userCompanyId && u.role === "admin") || null;
          }
        }
        const access = evaluateUserAccess(existingUser, companyDoc, ownerAdminDoc);
        if (!access.allowed) {
          const billing = access.expired ? await buildBillingPayload(existingUser, companyDoc, ownerAdminDoc) : undefined;
          return res.status(403).json({
            pendingApproval: access.pendingApproval,
            expired: access.expired,
            message: access.message,
            ...(billing ? { billing } : {})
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

      const token = signSessionToken({
        id: userToReturn.id,
        email: userToReturn.email,
        name: userToReturn.name,
        role: userToReturn.role,
        companyId: userToReturn.companyId,
        isSuperAdmin: isSuperAdminEmail(userToReturn.email)
      });

      res.json({ user: userToReturn, token });
    } catch (error: any) {
      console.error("Firebase login error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Auth Login
  app.post("/api/auth/login", async (req, res) => {
    try {
      const { email, password } = req.body || {};
      const emailLower = String(email || "").trim().toLowerCase();
      if (!emailLower || !password) {
        return res.status(400).json({ message: "Informe e-mail e senha." });
      }

      const userData = await findUserByEmail(emailLower);

      if (userData) {
        const isLegacyMaster = LEGACY_MASTER_EMAILS.has(emailLower);
        const passwordMatches = verifyPassword(String(password), userData, emailLower);

        if (passwordMatches) {
          const effectiveCompanyId = resolveUserCompanyId(userData);
          const companyDoc = effectiveCompanyId !== DEFAULT_COMPANY_ID ? await getDocument<any>("companies", effectiveCompanyId) : null;
          let ownerAdminDoc: any = null;
          if (userData.role !== "admin") {
            const allUsers = await getCollection<any>("users");
            if (userData.createdBy) {
              ownerAdminDoc = allUsers.find(u => u.id === userData.createdBy && u.role === "admin") || null;
            } else if (effectiveCompanyId !== DEFAULT_COMPANY_ID) {
              ownerAdminDoc = allUsers.find(u => resolveUserCompanyId(u) === effectiveCompanyId && u.role === "admin") || null;
            }
          }

          const access = evaluateUserAccess(userData, companyDoc, ownerAdminDoc);
          if (!access.allowed) {
            const billing = access.expired ? await buildBillingPayload(userData, companyDoc, ownerAdminDoc) : undefined;
            return res.status(403).json({
              pendingApproval: access.pendingApproval,
              expired: access.expired,
              message: access.message,
              ...(billing ? { billing } : {})
            });
          }

          const effectiveRole: "admin" | "employee" =
            userData.role === "admin" || isLegacyMaster ? "admin" : "employee";
          const safeUser = sanitizeUser({
            ...userData,
            role: effectiveRole,
            companyId: effectiveCompanyId
          }, {
            expiresAt: access.expiresAt ?? null,
            expiresDate: access.expiresDate ?? null,
            daysRemaining: access.daysRemaining ?? null
          });
          const token = signSessionToken({
            id: safeUser.id,
            email: emailLower,
            name: safeUser.name,
            role: effectiveRole,
            companyId: effectiveCompanyId,
            isSuperAdmin: isSuperAdminEmail(emailLower)
          });
          return res.json({ user: safeUser, token });
        }
      }

      // Check fallback default legacy admin ONLY when no DB record exists
      if (!userData && LEGACY_MASTER_EMAILS.has(emailLower) && (password === "admin" || password === "88122526Mi@#$")) {
        const masterUser = {
          id: "u-admin-master",
          name: "Michel (Administrador)",
          email: emailLower,
          role: "admin" as const,
          status: "ativo",
          companyId: DEFAULT_COMPANY_ID,
          isSuperAdmin: isSuperAdminEmail(emailLower)
        };
        const token = signSessionToken(masterUser);
        return res.json({ user: masterUser, token });
      }

      return res.status(401).json({ message: "E-mail ou senha incorretos." });
    } catch (error: any) {
      console.error("Login error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Current Authenticated Session Info
  app.get("/api/auth/me", requireAuth, async (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // Account Automatic Billing Info (for logged-in user)
  app.get("/api/billing/info", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const dbUser = await getDocument<any>("users", req.authUser!.id);
      if (!dbUser) {
        const cfg = await getSuperAdminBillingConfig();
        return res.json({ billing: { ...cfg, isExpired: false, daysRemaining: null, amount: cfg.defaultMonthlyAmount } });
      }
      const companyId = resolveUserCompanyId(dbUser);
      const companyDoc = companyId !== DEFAULT_COMPANY_ID ? await getDocument<any>("companies", companyId) : null;
      let ownerAdminDoc: any = null;
      if (dbUser.role !== "admin") {
        const allUsers = await getCollection<any>("users");
        if (dbUser.createdBy) {
          ownerAdminDoc = allUsers.find(u => u.id === dbUser.createdBy && u.role === "admin") || null;
        } else if (companyId !== DEFAULT_COMPANY_ID) {
          ownerAdminDoc = allUsers.find(u => resolveUserCompanyId(u) === companyId && u.role === "admin") || null;
        }
      }
      const billing = await buildBillingPayload(dbUser, companyDoc, ownerAdminDoc);
      res.json({ billing });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Customer notifies Super Admin that PIX was paid (supports authenticated session OR expired login credentials)
  app.post("/api/billing/notify-payment", async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = await authenticateRequest(req);
      let targetUser: any = null;

      if (authUser) {
        targetUser = await getDocument<any>("users", authUser.id);
      } else {
        const emailLower = String(req.body?.email || "").trim().toLowerCase();
        const password = String(req.body?.password || "");
        if (!emailLower || !password) {
          return res.status(401).json({ error: "Faça login ou informe e-mail e senha da conta para avisar o pagamento." });
        }
        const found = await findUserByEmail(emailLower);
        if (!found || !verifyPassword(password, found, emailLower)) {
          return res.status(401).json({ error: "Credenciais inválidas para registrar o aviso de PIX." });
        }
        targetUser = found;
      }

      if (!targetUser) {
        return res.status(404).json({ error: "Conta não encontrada." });
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const todayBr = getTodayBrazilDateStr(now);
      const cfg = await getSuperAdminBillingConfig();
      const parsedAmount = parseCurrencyInput(req.body?.amount);
      const effectiveAmount =
        parsedAmount !== null && parsedAmount > 0
          ? parsedAmount
          : resolveAccountMonthlyAmount(targetUser, null, null, cfg.defaultMonthlyAmount);
      const notes = String(req.body?.notes || "Cliente informou pagamento PIX pelo sistema").trim();

      const notice = {
        date: nowIso,
        dateStr: todayBr,
        amount: effectiveAmount,
        notes,
        status: "pending" as const
      };

      const companyId = resolveUserCompanyId(targetUser);
      await setDoc(doc(db, "users", targetUser.id), convertToFirestore({
        ...targetUser,
        paymentNotice: notice,
        updatedAt: nowIso
      }));

      if (companyId !== DEFAULT_COMPANY_ID) {
        const existingCompany = await getDocument<any>("companies", companyId);
        if (existingCompany) {
          await setDoc(doc(db, "companies", companyId), convertToFirestore({
            ...existingCompany,
            paymentNotice: notice,
            updatedAt: nowIso
          }));
        }
      }

      res.json({
        success: true,
        paymentNotice: notice,
        message: "Aviso de pagamento PIX enviado ao Administrador Principal! Aguarde a confirmação."
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Public OS Tracking Lookup (safe non-PII single OS lookup)
  app.get("/api/public/track", async (req, res) => {
    try {
      const osQuery = String(req.query.os || req.query.control || "").trim();
      if (!osQuery) {
        return res.status(400).json({ message: "Informe o número da Ordem de Serviço." });
      }
      const all = await getCollection<Atendimento>("atendimentos");
      const found = all.find(a =>
        String(a.controlNumber || "").toLowerCase() === osQuery.toLowerCase() ||
        String(a.id || "") === osQuery
      );
      if (!found) {
        return res.status(404).json({ message: "Ordem de serviço não encontrada." });
      }
      return res.json({
        controlNumber: found.controlNumber,
        item: found.item,
        brand: found.brand,
        model: found.model,
        defeito: found.defeito || "Avaliação técnica",
        status: found.status,
        detailedStatus: (found as any).detailedStatus || "",
        entryDate: found.entryDate,
        exitDate: found.exitDate || null,
        services: (found.services || []).map(s => ({ name: s.name, price: Number(s.price) || 0 })),
        totalAmount: Number(found.totalAmount) || 0,
        garantia: (found as any).garantia || ""
      });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // Dashboard Stats
  app.get("/api/stats", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const isAdmin = req.authUser!.role === "admin";

      const [atendimentos, pagamentos, despesas, vendas] = await Promise.all([
        getCollectionForCompany<Atendimento>("atendimentos", companyId),
        getCollectionForCompany<Pagamento>("pagamentos", companyId),
        getCollectionForCompany<Despesa>("despesas", companyId),
        getCollectionForCompany<Venda>("vendas", companyId)
      ]);
      
      const naAssistenciaCount = atendimentos.filter(a => a.status === "na_assistencia").length;
      const entregaCount = atendimentos.filter(a => a.status === "entrega").length;

      if (!isAdmin) {
        return res.json({
          naAssistenciaCount,
          entregaCount,
          financials: {
            cash: 0,
            card: 0,
            pending: 0,
            expenses: 0,
            totalCollected: 0,
            directSalesTotal: 0,
            serviceOrdersTotal: 0
          }
        });
      }

      // Get target date with local offset (defaults to 180 min / UTC-3 for Brazil if not specified)
      const offsetQuery = req.query.offset !== undefined && req.query.offset !== null && req.query.offset !== ""
        ? Number(req.query.offset)
        : 180;
      const effectiveOffset = !isNaN(offsetQuery) ? offsetQuery : 180;

      const todayQuery = req.query.today as string;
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

      const estornadaVendaIds = new Set(
        vendas.filter(v => v.status === "estornada").map(v => v.id)
      );

      let cash = 0;
      let card = 0;
      let totalCollected = 0;

      const todayPagamentos = pagamentos.filter(p => {
        if (!p.date || !isDateMatchToday(p.date)) return false;
        if (p.status === "estornada") return false;
        if (p.vendaId && estornadaVendaIds.has(p.vendaId)) return false;
        return true;
      });

      const seenOrderIds = new Set<string>();
      const uniqueTodayPayments: Pagamento[] = [];
      todayPagamentos.forEach(p => {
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

      uniqueTodayPayments.forEach(p => {
        const amt = Number(p.totalAmount) || 0;
        if (p.splitPayments) {
          cash += Number(p.splitPayments.cash) || 0;
          card += (Number(p.splitPayments.pix) || 0) + (Number(p.splitPayments.debit) || 0) + (Number(p.splitPayments.credit) || 0);
        } else if (p.method === "cash") {
          cash += amt;
        } else {
          card += amt;
        }
        totalCollected += amt;

        if (p.atendimentoId) {
          serviceOrdersTotal += amt;
        } else {
          directSalesTotal += amt;
        }
      });

      const pending = atendimentos
        .filter(a => a.status !== "finalizado")
        .reduce((acc, a) => acc + (Number(a.totalAmount) || 0), 0);

      const todayDespesas = despesas.filter(d => d.date && isDateMatchToday(d.date));
      const expenses = todayDespesas.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);

      res.json({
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
      });
    } catch (error: any) {
      console.error("Stats error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Clientes REST
  app.get("/api/clientes", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Cliente>("clientes", req.authUser!.companyId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/clientes", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = "c-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newCliente: any = {
        id,
        companyId: req.authUser!.companyId,
        createdBy: req.authUser!.id,
        name: req.body.name || "",
        email: req.body.email || "",
        phone: req.body.phone || "",
        cpf: req.body.cpf || "",
        cnpj: req.body.cnpj || "",
        documentType: req.body.documentType || (req.body.cnpj ? "cnpj" : "cpf"),
        address: req.body.address || ""
      };
      await setDocument("clientes", id, newCliente);
      res.status(201).json(newCliente);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/clientes/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const item = await getDocument<Cliente>("clientes", req.params.id);
      if (!item) return res.status(404).json({ error: "Cliente não encontrado" });
      if (!belongsToCompany(item, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      res.json(item);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/clientes/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const existing = await getDocument<Cliente>("clientes", id);
      if (!existing) return res.status(404).json({ message: "Cliente não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      
      const updated = {
        ...existing,
        companyId: resolveEffectiveCompanyId(existing),
        name: req.body.name ?? existing.name,
        email: req.body.email ?? existing.email,
        phone: req.body.phone ?? existing.phone,
        cpf: req.body.cpf ?? existing.cpf,
        cnpj: req.body.cnpj ?? (existing as any).cnpj ?? "",
        documentType: req.body.documentType ?? (existing as any).documentType ?? "cpf",
        address: req.body.address ?? existing.address
      };
      await setDocument("clientes", id, updated);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/clientes/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Cliente>("clientes", req.params.id);
      if (!existing) return res.status(404).json({ error: "Cliente não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("clientes", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Atendimentos REST
  app.get("/api/atendimentos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Atendimento>("atendimentos", req.authUser!.companyId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/atendimentos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const item = await getDocument<Atendimento>("atendimentos", req.params.id);
      if (!item) return res.status(404).json({ error: "Atendimento não encontrado" });
      if (!belongsToCompany(item, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      res.json(item);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/atendimentos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const configRef = doc(db, "config", getConfigDocId("main", companyId));
      let nextNum = 1;

      await runTransaction(db, async (transaction) => {
        const sfDoc = await transaction.get(configRef);
        if (!sfDoc.exists()) {
          transaction.set(configRef, convertToFirestore({
            nextControlNumber: 2,
            printerConfigured: false,
            companyId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            createdBy: req.authUser!.id
          }));
          nextNum = 1;
        } else {
          nextNum = sfDoc.data()?.nextControlNumber || 1;
          transaction.update(configRef, {
            nextControlNumber: nextNum + 1,
            updatedAt: Timestamp.now()
          });
        }
      });

      const controlNumber = `OS-${String(nextNum).padStart(4, "0")}`;
      const id = "a-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const ficarNaAssistencia = req.body.ficarNaAssistencia !== undefined ? req.body.ficarNaAssistencia : true;
      const tipoDocumento = req.body.tipoDocumento || (ficarNaAssistencia ? "os" : "orcamento");

      const newAtendimento: any = {
        id,
        companyId,
        createdBy: req.authUser!.id,
        controlNumber,
        status: "na_assistencia",
        detailedStatus: ficarNaAssistencia ? "Aguardando Análise" : "Orçamento (Aparelho com o cliente)",
        clienteId: req.body.clienteId,
        item: req.body.item || "Celular",
        brand: req.body.brand || "",
        model: req.body.model || "",
        imei: req.body.imei || "",
        defeito: req.body.defeito || "",
        observations: req.body.observations || "",
        photoUrl: req.body.photoUrl || "",
        photoUrls: req.body.photoUrls || [],
        services: req.body.services || [],
        products: req.body.products || [],
        entryDate: new Date().toISOString(),
        totalAmount: req.body.totalAmount || 0,
        tipoDocumento,
        ficarNaAssistencia,
        storageGb: req.body.storageGb || "",
        senhaDesbloqueio: req.body.senhaDesbloqueio || "",
        padraoDesbloqueio: req.body.padraoDesbloqueio || "",
        checklist: req.body.checklist || {},
        avarias: req.body.avarias || {},
        assinaturaCliente: req.body.assinaturaCliente || "",
        termoAceito: req.body.termoAceito !== undefined ? req.body.termoAceito : true,
        garantia: req.body.garantia || "Garantia de 90 dias (3 meses)"
      };

      await setDocument("atendimentos", id, newAtendimento);
      res.status(201).json(newAtendimento);
    } catch (error: any) {
      console.error("Error creating order:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/atendimentos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const existing = await getDocument<Atendimento>("atendimentos", id);
      if (!existing) return res.status(404).json({ message: "Atendimento não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }

      const updated: Atendimento = {
        ...existing,
        ...req.body,
        id,
        companyId: resolveEffectiveCompanyId(existing)
      };
      await setDocument("atendimentos", id, updated);

      if (updated.status === "finalizado" || updated.detailedStatus === "Pronto para entrega" || updated.detailedStatus === "Entregue / Finalizado") {
        await scheduleFeedbackForAtendimento(updated, resolveEffectiveCompanyId(existing));
      }

      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/atendimentos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Atendimento>("atendimentos", req.params.id);
      if (!existing) return res.status(404).json({ error: "Atendimento não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("atendimentos", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Servicos REST
  app.get("/api/servicos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Servico>("servicos", req.authUser!.companyId);
      res.json(list.sort((a, b) => (a.position || 0) - (b.position || 0)));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/servicos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const id = "s-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const currentList = await getCollectionForCompany<Servico>("servicos", companyId);
      
      const newService: any = {
        id,
        companyId,
        createdBy: req.authUser!.id,
        name: req.body.name,
        description: req.body.description || "",
        price: Number(req.body.price) || 0,
        position: Number(req.body.position) || currentList.length + 1,
        isPriceCustom: !!req.body.isPriceCustom
      };
      await setDocument("servicos", id, newService);
      res.status(201).json(newService);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/servicos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const item = await getDocument<Servico>("servicos", req.params.id);
      if (!item) return res.status(404).json({ error: "Serviço não encontrado" });
      if (!belongsToCompany(item, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      res.json(item);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/servicos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const existing = await getDocument<Servico>("servicos", id);
      if (!existing) return res.status(404).json({ error: "Not found" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      
      const updated = {
        ...existing,
        companyId: resolveEffectiveCompanyId(existing),
        name: req.body.name ?? existing.name,
        description: req.body.description ?? existing.description,
        price: req.body.price !== undefined ? Number(req.body.price) : existing.price,
        position: req.body.position !== undefined ? Number(req.body.position) : existing.position,
        isPriceCustom: req.body.isPriceCustom !== undefined ? !!req.body.isPriceCustom : existing.isPriceCustom
      };
      await setDocument("servicos", id, updated);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/servicos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Servico>("servicos", req.params.id);
      if (!existing) return res.status(404).json({ error: "Serviço não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("servicos", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Produtos REST
  app.get("/api/produtos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Produto>("produtos", req.authUser!.companyId);
      res.json(list.sort((a, b) => (a.position || 0) - (b.position || 0)));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/produtos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const item = await getDocument<Produto>("produtos", req.params.id);
      if (!item) return res.status(404).json({ error: "Produto não encontrado" });
      if (!belongsToCompany(item, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      res.json(item);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/produtos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const id = "p-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const currentList = await getCollectionForCompany<Produto>("produtos", companyId);
      
      const newProduct: any = {
        id,
        companyId,
        createdBy: req.authUser!.id,
        name: req.body.name,
        description: req.body.description || "",
        price: Number(req.body.price) || 0,
        cost: Number(req.body.cost) || 0,
        stock: Number(req.body.stock) || 0,
        minStockAlert: Number(req.body.minStockAlert) || 0,
        barcode: req.body.barcode || "",
        position: Number(req.body.position) || currentList.length + 1,
        imageUrl: req.body.imageUrl || "",
        warranty: req.body.warranty || "",
        autoRestock: !!req.body.autoRestock,
        targetStock: req.body.targetStock ? Number(req.body.targetStock) : undefined,
        supplier: req.body.supplier || "",
        supplierPhone: req.body.supplierPhone || ""
      };
      await setDocument("produtos", id, newProduct);
      res.status(201).json(newProduct);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/produtos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const existing = await getDocument<Produto>("produtos", id);
      if (!existing) return res.status(404).json({ error: "Not found" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      
      const updated = {
        ...existing,
        companyId: resolveEffectiveCompanyId(existing),
        name: req.body.name ?? existing.name,
        description: req.body.description ?? existing.description,
        price: req.body.price !== undefined ? Number(req.body.price) : existing.price,
        cost: req.body.cost !== undefined ? Number(req.body.cost) : (existing.cost || 0),
        stock: req.body.stock !== undefined ? Number(req.body.stock) : existing.stock,
        minStockAlert: req.body.minStockAlert !== undefined ? Number(req.body.minStockAlert) : existing.minStockAlert,
        barcode: req.body.barcode ?? existing.barcode,
        position: req.body.position !== undefined ? Number(req.body.position) : existing.position,
        imageUrl: req.body.imageUrl !== undefined ? req.body.imageUrl : existing.imageUrl,
        warranty: req.body.warranty !== undefined ? req.body.warranty : (existing as any).warranty,
        autoRestock: req.body.autoRestock !== undefined ? !!req.body.autoRestock : (existing as any).autoRestock,
        targetStock: req.body.targetStock !== undefined ? req.body.targetStock : (existing as any).targetStock,
        supplier: req.body.supplier !== undefined ? req.body.supplier : (existing as any).supplier,
        supplierPhone: req.body.supplierPhone !== undefined ? req.body.supplierPhone : (existing as any).supplierPhone
      };
      await setDocument("produtos", id, updated);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/produtos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Produto>("produtos", req.params.id);
      if (!existing) return res.status(404).json({ error: "Produto não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("produtos", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Despesas REST
  app.get("/api/despesas", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Despesa>("despesas", req.authUser!.companyId);
      list.sort((a, b) => {
        const dateA = a.date ? new Date(a.date).getTime() : 0;
        const dateB = b.date ? new Date(b.date).getTime() : 0;
        return dateB - dateA;
      });
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/despesas", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = "des-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newDespesa: any = {
        id,
        companyId: req.authUser!.companyId,
        createdBy: req.authUser!.id,
        description: String(req.body.description || "Despesa").trim(),
        amount: Number(req.body.amount) || 0,
        date: req.body.date || new Date().toISOString().substring(0, 10)
      };
      await setDocument("despesas", id, newDespesa);
      res.status(201).json(newDespesa);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/despesas/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Despesa>("despesas", req.params.id);
      if (!existing) return res.status(404).json({ error: "Despesa não encontrada" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("despesas", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Convenios REST
  app.get("/api/convenios", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Convenio>("convenios", req.authUser!.companyId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/convenios", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = "cov-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newConvenio: any = {
        id,
        companyId: req.authUser!.companyId,
        createdBy: req.authUser!.id,
        name: req.body.name,
        discountPercent: Number(req.body.discountPercent) || 0
      };
      await setDocument("convenios", id, newConvenio);
      res.status(201).json(newConvenio);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/convenios/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Convenio>("convenios", req.params.id);
      if (!existing) return res.status(404).json({ error: "Convênio não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("convenios", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Agendamentos REST
  app.get("/api/agendamentos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Agendamento>("agendamentos", req.authUser!.companyId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/agendamentos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = "ag-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newAg: any = {
        id,
        companyId: req.authUser!.companyId,
        createdBy: req.authUser!.id,
        clienteId: req.body.clienteId,
        date: req.body.date,
        time: req.body.time,
        service: req.body.service,
        notes: req.body.notes || ""
      };
      await setDocument("agendamentos", id, newAg);
      res.status(201).json(newAg);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/agendamentos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Agendamento>("agendamentos", req.params.id);
      if (!existing) return res.status(404).json({ error: "Agendamento não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("agendamentos", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Checklists REST
  app.get("/api/checklists", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Checklist>("checklists", req.authUser!.companyId);
      list.sort((a, b) => {
        const tA = new Date(a.createdAt || a.dataEntrada || 0).getTime();
        const tB = new Date(b.createdAt || b.dataEntrada || 0).getTime();
        return tB - tA;
      });
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/checklists/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const item = await getDocument<Checklist>("checklists", req.params.id);
      if (!item) return res.status(404).json({ message: "Checklist não encontrado" });
      if (!belongsToCompany(item, req.authUser!.companyId)) {
        return res.status(403).json({ message: "Acesso negado." });
      }
      res.json(item);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/checklists", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const existing = await getCollectionForCompany<Checklist>("checklists", companyId);
      const nextNum = existing.length + 1;
      const numeroDoc = req.body.numeroDoc || `CK-${String(nextNum).padStart(4, "0")}`;
      const id = req.body.id || ("chk-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex"));

      const newChecklist: any = {
        id,
        companyId,
        createdBy: req.authUser!.id,
        docType: req.body.docType || "ordem_servico",
        numeroDoc,
        clienteId: req.body.clienteId || "",
        clienteNome: req.body.clienteNome || "Cliente Balcão",
        rgCpf: req.body.rgCpf || "",
        telefone: req.body.telefone || "",
        dataEntrada: req.body.dataEntrada || new Date().toISOString().split("T")[0],
        marcaModelo: req.body.marcaModelo || "",
        senhaTexto: req.body.senhaTexto || "",
        senhaPadrao: Array.isArray(req.body.senhaPadrao) ? req.body.senhaPadrao : [],
        imei: req.body.imei || "",
        gbMemoria: req.body.gbMemoria || "",
        cor: req.body.cor || "",
        items: Array.isArray(req.body.items) ? req.body.items : [],
        damageMarks: Array.isArray(req.body.damageMarks) ? req.body.damageMarks : [],
        avariasDescricao: req.body.avariasDescricao || "",
        problemaRelatado: req.body.problemaRelatado || "",
        servicoExecutado: req.body.servicoExecutado || "",
        valor: typeof req.body.valor === "number" ? req.body.valor : parseFloat(req.body.valor) || 0,
        diasGarantia: typeof req.body.diasGarantia === "number" ? req.body.diasGarantia : 90,
        retiradoEm: req.body.retiradoEm || "",
        assinaturaCliente: req.body.assinaturaCliente || "",
        status: req.body.status || "aberto",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      await setDocument("checklists", id, newChecklist);
      res.status(201).json(newChecklist);
    } catch (error: any) {
      console.error("Error creating checklist:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/checklists/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const current = await getDocument<Checklist>("checklists", id);
      if (!current) return res.status(404).json({ message: "Checklist não encontrado" });
      if (!belongsToCompany(current, req.authUser!.companyId)) {
        return res.status(403).json({ message: "Acesso negado." });
      }

      const updatedChecklist: Checklist = {
        ...current,
        ...req.body,
        id,
        companyId: resolveEffectiveCompanyId(current),
        updatedAt: new Date().toISOString()
      };

      await setDocument("checklists", id, updatedChecklist);
      res.json(updatedChecklist);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/checklists/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Checklist>("checklists", req.params.id);
      if (!existing) return res.status(404).json({ message: "Checklist não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ message: "Acesso negado." });
      }
      await deleteDocument("checklists", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Marcas REST
  app.get("/api/marcas", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Marca>("marcas", req.authUser!.companyId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/marcas", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = "m-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newMarca: any = {
        id,
        companyId: req.authUser!.companyId,
        createdBy: req.authUser!.id,
        name: req.body.name
      };
      await setDocument("marcas", id, newMarca);
      res.status(201).json(newMarca);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/marcas/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Marca>("marcas", req.params.id);
      if (!existing) return res.status(404).json({ error: "Marca não encontrada" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("marcas", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Itens REST
  app.get("/api/itens", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Item>("itens", req.authUser!.companyId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/itens", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = "i-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newItem: any = {
        id,
        companyId: req.authUser!.companyId,
        createdBy: req.authUser!.id,
        name: req.body.name
      };
      await setDocument("itens", id, newItem);
      res.status(201).json(newItem);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/itens/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Item>("itens", req.params.id);
      if (!existing) return res.status(404).json({ error: "Item não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("itens", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Funcionários & Administradores da Loja (scoped strictly to current store; hides Super Admin from store admins)
  const LTEC_SHARED_STORE_EMAILS = new Set([
    "concertos.ltec@gmail.com",
    "conserto.itec@gmail.com",
    "likaos.tomas@gmail.com"
  ]);

  function isProtectedSuperAdminUser(u: any): boolean {
    const targetEmail = String(u?.email || "").trim().toLowerCase();
    return (
      isSuperAdminEmail(targetEmail) ||
      targetEmail === "admin@minhaassistencia.com" ||
      u?.id === "u-1" ||
      u?.id === "u-admin-master"
    );
  }

  app.get("/api/users", requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const currentAdminId = req.authUser!.id;
      const requesterEmail = String(req.authUser!.email || "").trim().toLowerCase();
      const requesterIsSuperAdmin = isSuperAdminEmail(requesterEmail);
      const requesterIsLtec = LTEC_SHARED_STORE_EMAILS.has(requesterEmail);
      const allUsers = await getCollection<User>("users");

      const filtered = allUsers.filter(u => {
        const targetEmail = String(u.email || "").trim().toLowerCase();
        const targetCompanyId = resolveUserCompanyId(u);

        if (requesterIsSuperAdmin) {
          if (targetCompanyId !== companyId) return false;
          // Super Admin sees their own account + store employees (other stores managed in ADMIN SUPREMO)
          return u.id === currentAdminId || isSuperAdminEmail(targetEmail) || (u.role !== "admin" && !LTEC_SHARED_STORE_EMAILS.has(targetEmail));
        }

        // Regular store admins NEVER see Super Admin accounts
        if (isProtectedSuperAdminUser(u)) {
          return false;
        }

        const belongsToLtecShared = requesterIsLtec && LTEC_SHARED_STORE_EMAILS.has(targetEmail);
        if (targetCompanyId !== companyId && !belongsToLtecShared) {
          return false;
        }

        return true;
      });

      // Deduplicate by email (prioritize current logged-in user record)
      const dedupMap = new Map<string, User>();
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

      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/users", requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const cleanName = String(req.body.name || "").trim();
      const emailLower = String(req.body.email || "").trim().toLowerCase();
      const rawPassword = String(req.body.password || "");

      if (!cleanName || !emailLower || !emailLower.includes("@")) {
        return res.status(400).json({ error: "Nome e e-mail válido são obrigatórios." });
      }
      if (rawPassword.length < 4) {
        return res.status(400).json({ error: "A senha do funcionário deve ter pelo menos 4 caracteres." });
      }

      const existing = await findUserByEmail(emailLower);
      if (existing || LEGACY_MASTER_EMAILS.has(emailLower)) {
        return res.status(409).json({ error: "Já existe uma conta cadastrada com este e-mail." });
      }

      const id = "u-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newUser: any = {
        id,
        companyId,
        createdBy: req.authUser!.id,
        name: cleanName,
        email: emailLower,
        passwordHash: hashPassword(rawPassword),
        role: "employee",
        status: "ativo"
      };
      await setDocument("users", id, newUser);
      res.status(201).json(sanitizeUser(newUser));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/users/:id", requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const existing = await getDocument<any>("users", id);
      if (!existing) return res.status(404).json({ error: "Usuário não encontrado." });
      const targetCompanyId = resolveUserCompanyId(existing);
      const existingEmailLower = String(existing.email || "").trim().toLowerCase();
      const requesterEmailLower = String(req.authUser!.email || "").trim().toLowerCase();
      const sharedLtecAccess =
        LTEC_SHARED_STORE_EMAILS.has(requesterEmailLower) &&
        LTEC_SHARED_STORE_EMAILS.has(existingEmailLower);

      if (targetCompanyId !== req.authUser!.companyId && !sharedLtecAccess) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      if (existing.id !== req.authUser!.id && isProtectedSuperAdminUser(existing)) {
        return res.status(403).json({ error: "Não é permitido alterar a conta do Administrador Supremo." });
      }

      const nextEmail = req.body.email ? String(req.body.email).trim().toLowerCase() : existing.email;
      if (nextEmail !== String(existing.email || "").toLowerCase()) {
        const collision = await findUserByEmail(nextEmail);
        if (collision && collision.id !== id) {
          return res.status(409).json({ error: "Este e-mail já está em uso por outra conta." });
        }
      }

      const updated: any = {
        ...existing,
        companyId: targetCompanyId,
        name: req.body.name ? String(req.body.name).trim() : existing.name,
        email: nextEmail,
        role: existing.id === req.authUser!.id || existing.role === "admin"
          ? "admin"
          : (req.body.role === "employee" ? "employee" : existing.role)
      };

      if (req.body.password && String(req.body.password).length > 0) {
        if (String(req.body.password).length < 4) {
          return res.status(400).json({ error: "A nova senha deve ter pelo menos 4 caracteres." });
        }
        updated.passwordHash = hashPassword(String(req.body.password));
        delete updated.password;
      }

      await setDoc(doc(db, "users", id), convertToFirestore({ ...updated, updatedAt: Timestamp.now() }));
      res.json(sanitizeUser({ ...updated, id }));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/users/:id", requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      if (id === "u-1") {
        return res.status(400).json({ error: "O Administrador padrão não pode ser excluído!" });
      }
      if (id === req.authUser!.id) {
        return res.status(400).json({ error: "Você não pode excluir sua própria conta enquanto estiver conectado." });
      }
      const existing = await getDocument<User>("users", id);
      if (!existing) return res.status(404).json({ error: "Usuário não encontrado." });
      if (resolveUserCompanyId(existing) !== req.authUser!.companyId) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      if (existing.role === "admin" || (existing.email && LEGACY_MASTER_EMAILS.has(existing.email.toLowerCase()))) {
        return res.status(403).json({ error: "Não é permitido excluir contas de administrador!" });
      }
      await deleteDocument("users", id);
      res.json({ success: true, id });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Helper to schedule feedback for an atendimento (scoped by companyId)
  async function scheduleFeedbackForAtendimento(at: Atendimento, companyId: string = resolveEffectiveCompanyId(at)): Promise<any | null> {
    try {
      let config = await getDocument<any>("config", getConfigDocId("feedback", companyId));
      if (!config) {
        config = {
          enabled: true,
          delayHours: 3,
          messageTemplate: "Olá, {cliente}! Tudo bem? Passando para saber se deu tudo certo com o seu {aparelho} ({marca} {modelo}). O que você achou do nosso atendimento e da manutenção? Seu feedback é muito importante para nós! 👇",
          readyMessageTemplate: "Olá, {cliente}! O seu aparelho ({aparelho} {marca} {modelo}) sob OS número {numero_os} já está PRONTO para retirada em nossa assistência!\n\nValor total do serviço: R$ {valor}.\n\nEstamos te aguardando!",
          entryMessageTemplate: "Olá, {cliente}! Recebemos o seu aparelho ({aparelho} {marca} {modelo}) em nossa assistência técnica sob a OS número {numero_os}.\n\nVocê pode acompanhar o andamento do serviço diretamente conosco. Obrigado pela preferência!"
        };
      }

      const allFeedbacks = await getCollectionForCompany<any>("feedbacks", companyId);
      const existing = allFeedbacks.find(fb => fb.atendimentoId === at.id);
      if (existing) {
        return existing;
      }

      let clientName = "Cliente";
      let clientPhone = "";
      if (at.clienteId) {
        const client = await getDocument<Cliente>("clientes", at.clienteId);
        if (client && belongsToCompany(client, companyId)) {
          clientName = client.name || clientName;
          clientPhone = client.phone || clientPhone;
        }
      }
      if (!clientPhone) {
        const allClients = await getCollectionForCompany<Cliente>("clientes", companyId);
        const cleanTarget = String(at.clienteId || "").trim().toLowerCase();
        const found = allClients.find(c =>
          (c.id && String(c.id).trim().toLowerCase() === cleanTarget) ||
          (c.name && cleanTarget && String(c.name).trim().toLowerCase() === cleanTarget)
        );
        if (found) {
          clientName = found.name || clientName;
          clientPhone = found.phone || clientPhone;
        }
      }

      const delayHours = Number(config.delayHours) >= 0 ? Number(config.delayHours) : 3;
      const delayMs = delayHours * 60 * 60 * 1000;
      const scheduledTime = new Date(Date.now() + delayMs).toISOString();

      let messageText = config.messageTemplate || "Olá, {cliente}! Tudo bem? Passando para saber se deu tudo certo com o seu {aparelho} ({marca} {modelo}). O que você achou do nosso atendimento e da manutenção? Seu feedback é muito importante para nós! 👇";
      const valorFormatted = Number(at.totalAmount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

      messageText = messageText
        .replace(/{cliente}/g, clientName)
        .replace(/{aparelho}/g, at.item || "aparelho")
        .replace(/{marca}/g, at.brand || "")
        .replace(/{modelo}/g, at.model || "")
        .replace(/{numero_os}/g, at.controlNumber || "")
        .replace(/{valor}/g, valorFormatted);

      const fbId = "fb-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
      const newFeedback = {
        id: fbId,
        companyId,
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
        messageText,
        createdAt: new Date().toISOString()
      };

      await setDocument("feedbacks", fbId, newFeedback);
      return newFeedback;
    } catch (fbErr) {
      console.error("Error scheduling feedback for atendimento:", fbErr);
      return null;
    }
  }

  // Helper to schedule feedback for a direct sale (scoped by companyId)
  async function scheduleFeedbackForVenda(v: Venda, companyId: string = resolveEffectiveCompanyId(v)): Promise<any | null> {
    try {
      if (!v.clienteName || v.clienteName === "Consumidor Final") return null;
      let config = await getDocument<any>("config", getConfigDocId("feedback", companyId));
      if (!config || config.enabled === false) return null;

      const allFeedbacks = await getCollectionForCompany<any>("feedbacks", companyId);
      const existing = allFeedbacks.find(fb => fb.vendaId === v.id);
      if (existing) return existing;

      let clientPhone = "";
      if (v.clienteId) {
        const client = await getDocument<Cliente>("clientes", v.clienteId);
        if (client && belongsToCompany(client, companyId)) clientPhone = client.phone || "";
      }
      if (!clientPhone && v.clienteName) {
        const allClients = await getCollectionForCompany<Cliente>("clientes", companyId);
        const found = allClients.find(c => c.name?.toLowerCase() === v.clienteName?.toLowerCase());
        if (found) clientPhone = found.phone || "";
      }

      const delayHours = Number(config.delayHours) >= 0 ? Number(config.delayHours) : 3;
      const delayMs = delayHours * 60 * 60 * 1000;
      const scheduledTime = new Date(Date.now() + delayMs).toISOString();

      const itemsSummary = (v.items || []).map(i => `${i.name} (x${i.quantity})`).join(", ");
      const messageText = `Olá, ${v.clienteName}! Tudo bem? Passando para agradecer sua compra (${itemsSummary}) em nossa loja! O que você achou dos produtos e do nosso atendimento? Seu feedback é muito importante para nós! 👇`;

      const fbId = "fb-venda-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
      const newFeedback = {
        id: fbId,
        companyId,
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
        messageText,
        createdAt: new Date().toISOString()
      };

      await setDocument("feedbacks", fbId, newFeedback);
      return newFeedback;
    } catch (err) {
      console.error("Error in scheduleFeedbackForVenda:", err);
      return null;
    }
  }

  // Payments & Exit finalization
  app.post("/api/pagamentos", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const { atendimentoId, totalAmount, receivedAmount, change, method, splitPayments, notesFin } = req.body;

      const at = await getDocument<Atendimento>("atendimentos", atendimentoId);
      if (!at) {
        return res.status(404).json({ message: "Atendimento não encontrado." });
      }
      if (!belongsToCompany(at, companyId)) {
        return res.status(403).json({ message: "Acesso negado." });
      }

      const allPagamentos = await getCollectionForCompany<Pagamento>("pagamentos", companyId);
      const existingPay = allPagamentos.find(p => p.atendimentoId === atendimentoId);
      if (existingPay) {
        if (at.status !== "finalizado" || !at.paymentId) {
          at.status = "finalizado";
          at.exitDate = at.exitDate || existingPay.date || new Date().toISOString();
          at.paymentId = existingPay.id;
          if (notesFin) at.notesFin = notesFin;
          await setDocument("atendimentos", at.id, at);
        }
        return res.status(200).json({ payment: existingPay, atendimento: at });
      }

      const payId = "pay-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newPayment: any = {
        id: payId,
        companyId,
        createdBy: req.authUser!.id,
        atendimentoId,
        totalAmount,
        receivedAmount,
        change,
        method,
        splitPayments: splitPayments || null,
        date: new Date().toISOString()
      };

      await setDocument("pagamentos", payId, newPayment);

      at.status = "finalizado";
      at.exitDate = new Date().toISOString();
      at.paymentId = payId;
      at.notesFin = notesFin || "";
      await setDocument("atendimentos", at.id, at);

      const products = at.products || [];
      for (const atProd of products) {
        const p = await getDocument<Produto>("produtos", atProd.productId);
        if (p && belongsToCompany(p, companyId)) {
          p.stock = Math.max(0, p.stock - atProd.quantity);
          await setDocument("produtos", p.id, p);
        }
      }

      await scheduleFeedbackForAtendimento(at, companyId);

      res.status(201).json({ payment: newPayment, atendimento: at });
    } catch (error: any) {
      console.error("Error finalizing payment:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/pagamentos/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<Pagamento>("pagamentos", req.params.id);
      if (!existing) return res.status(404).json({ error: "Pagamento não encontrado" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("pagamentos", req.params.id);
      res.json({ success: true, id: req.params.id });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Get Feedback config
  app.get("/api/config/feedback", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      let config = await getDocument<any>("config", getConfigDocId("feedback", companyId));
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
      res.json(config);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Save Feedback config
  app.post("/api/config/feedback", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const config = {
        companyId,
        enabled: req.body.enabled !== undefined ? !!req.body.enabled : true,
        delayHours: Number(req.body.delayHours) >= 0 ? Number(req.body.delayHours) : 3,
        messageTemplate: req.body.messageTemplate || "",
        readyMessageTemplate: req.body.readyMessageTemplate || "Olá, {cliente}! O seu aparelho ({aparelho} {marca} {modelo}) sob OS número {numero_os} já está PRONTO para retirada em nossa assistência!\n\nValor total do serviço: R$ {valor}.\n\nEstamos te aguardando!",
        entryMessageTemplate: req.body.entryMessageTemplate || "Olá, {cliente}! Recebemos o seu aparelho ({aparelho} {marca} {modelo}) em nossa assistência técnica sob a OS número {numero_os}.\n\nVocê pode acompanhar o andamento do serviço diretamente conosco. Obrigado pela preferência!",
        googleReviewUrl: req.body.googleReviewUrl || ""
      };
      await setDocument("config", getConfigDocId("feedback", companyId), config);
      res.json(config);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Get Theme config (returns generic default when unauthenticated, tenant-scoped when authenticated)
  app.get("/api/config/theme", async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = await authenticateRequest(req);
      if (!authUser) {
        return res.json({
          mode: "light",
          primaryColor: "#1E88E5",
          headerColor: "#1E88E5",
          headerStyle: "primary",
          cardContrast: "normal",
          companyName: "Minha Assistência.Tech",
          logoUrl: "",
          showLogoInHeader: true,
          showLogoAsBackground: true,
          backgroundLogoOpacity: 0.07
        });
      }

      const companyId = authUser.companyId;
      let config = await getDocument<any>("config", getConfigDocId("theme", companyId));
      if (!config) {
        let fallbackName = "Minha Assistência.Tech";
        if (companyId !== DEFAULT_COMPANY_ID) {
          const companyDoc = await getDocument<any>("companies", companyId);
          if (companyDoc?.name) fallbackName = companyDoc.name;
        }
        config = {
          mode: "light",
          primaryColor: "#1E88E5",
          headerColor: "#1E88E5",
          headerStyle: "primary",
          cardContrast: "normal",
          companyName: fallbackName,
          logoUrl: "",
          showLogoInHeader: true,
          showLogoAsBackground: true,
          backgroundLogoOpacity: 0.07
        };
      }
      res.json(config);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Save Theme config
  app.post("/api/config/theme", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const config = {
        companyId,
        mode: req.body.mode || "light",
        primaryColor: req.body.primaryColor || "#1E88E5",
        headerColor: req.body.headerColor || req.body.primaryColor || "#1E88E5",
        headerStyle: req.body.headerStyle || "primary",
        cardContrast: req.body.cardContrast || "normal",
        companyName: req.body.companyName || "Minha Assistência.Tech",
        logoUrl: req.body.logoUrl || "",
        showLogoInHeader: req.body.showLogoInHeader !== undefined ? req.body.showLogoInHeader : true,
        showLogoAsBackground: req.body.showLogoAsBackground !== undefined ? req.body.showLogoAsBackground : true,
        backgroundLogoOpacity: typeof req.body.backgroundLogoOpacity === "number" ? req.body.backgroundLogoOpacity : 0.07,
        updatedAt: new Date().toISOString()
      };
      await setDocument("config", getConfigDocId("theme", companyId), config);
      res.json(config);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Get Custom Statuses
  app.get("/api/config/status", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const statusDocId = getConfigDocId("status", companyId);
      let docData = await getDocument<any>("config", statusDocId);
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
      if (!docData || !docData.list) {
        docData = { list: defaultStatuses, companyId };
        await setDocument("config", statusDocId, docData);
      }
      res.json(docData.list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Add Custom Status
  app.post("/api/config/status", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const statusDocId = getConfigDocId("status", companyId);
      const newStatus = req.body.status;
      if (!newStatus || typeof newStatus !== "string" || !newStatus.trim()) {
        return res.status(400).json({ error: "Status inválido" });
      }
      
      let docData = await getDocument<any>("config", statusDocId);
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
      let list = docData && docData.list ? docData.list : [...defaultStatuses];
      
      const trimmed = newStatus.trim();
      if (!list.includes(trimmed)) {
        list.push(trimmed);
        await setDocument("config", statusDocId, { list, companyId });
      }
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Delete Custom Status
  app.delete("/api/config/status", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const statusDocId = getConfigDocId("status", companyId);
      const statusToDelete = req.body.status;
      if (!statusToDelete || typeof statusToDelete !== "string") {
        return res.status(400).json({ error: "Status inválido" });
      }
      let docData = await getDocument<any>("config", statusDocId);
      if (!docData || !docData.list) {
        return res.status(404).json({ error: "Configuração não encontrada" });
      }
      const updatedList = docData.list.filter((s: string) => s !== statusToDelete);
      await setDocument("config", statusDocId, { list: updatedList, companyId });
      res.json(updatedList);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Get Scheduled feedbacks
  app.get("/api/feedbacks", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<any>("feedbacks", req.authUser!.companyId);
      res.json(list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Create manual or custom feedback
  app.post("/api/feedbacks", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { clienteName, clientePhone, clienteId, atendimentoId, vendaId, item, brand, model, controlNumber, messageText, scheduledTime } = req.body;
      const fbId = "fb-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
      const newFeedback = {
        id: fbId,
        companyId: req.authUser!.companyId,
        createdBy: req.authUser!.id,
        clienteId: clienteId || "",
        clienteName: clienteName || "Cliente",
        clientePhone: clientePhone || "",
        atendimentoId: atendimentoId || "",
        vendaId: vendaId || "",
        controlNumber: controlNumber || "",
        item: item || "",
        brand: brand || "",
        model: model || "",
        scheduledTime: scheduledTime || new Date().toISOString(),
        status: "pending",
        messageText: messageText || "",
        createdAt: new Date().toISOString()
      };
      await setDocument("feedbacks", fbId, newFeedback);
      res.status(201).json(newFeedback);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Sync / Backfill post-sale feedback for all finalized atendimentos and sales
  app.post("/api/feedbacks/sync", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const [atendimentos, existingFeedbacks, vendas] = await Promise.all([
        getCollectionForCompany<Atendimento>("atendimentos", companyId),
        getCollectionForCompany<any>("feedbacks", companyId),
        getCollectionForCompany<Venda>("vendas", companyId)
      ]);

      const existingAtendimentoIds = new Set(existingFeedbacks.map(f => f.atendimentoId).filter(Boolean));
      const existingVendaIds = new Set(existingFeedbacks.map(f => f.vendaId).filter(Boolean));

      let createdCount = 0;
      const finalizedList = atendimentos.filter(a => 
        a.status === "finalizado" || 
        a.detailedStatus === "Pronto para entrega" || 
        a.detailedStatus === "Entregue / Finalizado"
      );

      for (const at of finalizedList) {
        if (!existingAtendimentoIds.has(at.id)) {
          const created = await scheduleFeedbackForAtendimento(at, companyId);
          if (created) {
            createdCount++;
            existingAtendimentoIds.add(at.id);
          }
        }
      }

      const eligibleVendas = vendas.filter(v => 
        v.status !== "estornada" && 
        v.clienteName && 
        v.clienteName !== "Consumidor Final"
      );

      for (const v of eligibleVendas) {
        if (!existingVendaIds.has(v.id)) {
          const created = await scheduleFeedbackForVenda(v, companyId);
          if (created) {
            createdCount++;
            existingVendaIds.add(v.id);
          }
        }
      }

      const updatedFeedbacks = await getCollectionForCompany<any>("feedbacks", companyId);
      res.json({
        success: true,
        syncedCount: createdCount,
        totalFeedbacks: updatedFeedbacks.length,
        feedbacks: updatedFeedbacks.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      });
    } catch (err: any) {
      console.error("Error syncing feedbacks:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // Update feedback status or text
  app.put("/api/feedbacks/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const existing = await getDocument<any>("feedbacks", id);
      if (!existing) return res.status(404).json({ error: "Feedback não encontrado." });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }

      const updated = {
        ...existing,
        ...req.body,
        companyId: resolveEffectiveCompanyId(existing),
        sentAt: req.body.status === "sent" ? (existing.sentAt || new Date().toISOString()) : existing.sentAt
      };
      await setDocument("feedbacks", id, updated);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Delete feedback
  app.delete("/api/feedbacks/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const existing = await getDocument<any>("feedbacks", req.params.id);
      if (!existing) return res.status(404).json({ error: "Feedback não encontrado." });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      await deleteDocument("feedbacks", req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // History / Reports (Admin only, scoped by companyId)
  app.get("/api/reports", requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const { type, date, startDate, endDate, offset } = req.query;
      const offsetQuery = offset ? Number(offset) : null;

      const [pagamentos, despesas, atendimentos, vendas, produtos] = await Promise.all([
        getCollectionForCompany<Pagamento>("pagamentos", companyId),
        getCollectionForCompany<Despesa>("despesas", companyId),
        getCollectionForCompany<Atendimento>("atendimentos", companyId),
        getCollectionForCompany<Venda>("vendas", companyId),
        getCollectionForCompany<Produto>("produtos", companyId)
      ]);

      const productCostMap = new Map<string, number>();
      produtos.forEach(p => {
        productCostMap.set(p.id, p.cost || 0);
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

      let filteredPayments: Pagamento[] = [];
      let startLimitStr: string;
      let endLimitStr: string;

      if (type === "daily") {
        const targetDateStr = (date as string) || new Date(Date.now() - (effectiveOffset * 60000)).toISOString().substring(0, 10);
        startLimitStr = targetDateStr;
        endLimitStr = targetDateStr;
      } else {
        startLimitStr = (startDate as string) || new Date(Date.now() - (effectiveOffset * 60000)).toISOString().substring(0, 10);
        endLimitStr = (endDate as string) || new Date(Date.now() - (effectiveOffset * 60000)).toISOString().substring(0, 10);
      }

      const matchDateRange = (isoString: string) => {
        if (!isoString) return false;
        if (type === "all") return true;
        const localDate = getLocalDateStr(isoString);
        return localDate >= startLimitStr && localDate <= endLimitStr;
      };

      const estornadaVendaIds = new Set(
        vendas.filter(v => v.status === "estornada").map(v => v.id)
      );

      const rawFilteredPayments = pagamentos.filter(p => {
        if (!p.date || !matchDateRange(p.date)) return false;
        if (p.status === "estornada") return false;
        if (p.vendaId && estornadaVendaIds.has(p.vendaId)) return false;
        return true;
      });
      const seenOrderPayIds = new Set<string>();
      filteredPayments = [];
      rawFilteredPayments.forEach(p => {
        if (p.atendimentoId) {
          if (seenOrderPayIds.has(p.atendimentoId)) {
            return;
          }
          seenOrderPayIds.add(p.atendimentoId);
        }
        filteredPayments.push(p);
      });

      const filteredExpenses = despesas.filter(d => matchDateRange(d.date));

      const closedOrders = atendimentos.filter(a => {
        if (a.status !== "finalizado" || !a.exitDate) return false;
        return matchDateRange(a.exitDate);
      });

      const filteredVendas = vendas.filter(v => matchDateRange(v.date) && v.status !== "estornada");

      let directSalesRevenue = 0;
      let directSalesCost = 0;
      filteredVendas.forEach(v => {
        const items = v.items || [];
        items.forEach(item => {
          const qty = item.quantity || 1;
          const price = item.price || 0;
          const cost = item.cost !== undefined ? item.cost : (productCostMap.get(item.productId) || 0);
          
          directSalesRevenue += price * qty;
          directSalesCost += cost * qty;
        });
      });

      let serviceProductsRevenue = 0;
      let serviceProductsCost = 0;
      closedOrders.forEach(a => {
        const productsUsed = a.products || [];
        productsUsed.forEach(p => {
          const qty = p.quantity || 1;
          const price = p.price || 0;
          const cost = p.cost !== undefined && p.cost !== null ? p.cost : (productCostMap.get(p.productId) || 0);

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
        if (p.splitPayments) {
          totalCash += Number(p.splitPayments.cash || 0);
          totalCard += Number(p.splitPayments.pix || 0) + Number(p.splitPayments.debit || 0) + Number(p.splitPayments.credit || 0);
        } else if (p.method === "cash") {
          totalCash += p.totalAmount;
        } else {
          totalCard += p.totalAmount;
        }
      });

      const totalRevenue = totalCash + totalCard;
      const totalExpense = filteredExpenses.reduce((acc, d) => acc + d.amount, 0);
      const grossProfit = totalRevenue - productCost;
      const netProfit = totalRevenue - productCost - totalExpense;

      const productSalesMap = new Map<string, {
        productId: string;
        name: string;
        quantitySold: number;
        totalRevenue: number;
        totalCost: number;
        profit: number;
      }>();

      filteredVendas.forEach(v => {
        (v.items || []).forEach(item => {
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

      closedOrders.forEach(a => {
        (a.products || []).forEach(p => {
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

      let totalStockUnits = 0;
      let totalStockValueCost = 0;
      let totalStockValuePrice = 0;
      let lowStockCount = 0;

      produtos.forEach(p => {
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

      res.json({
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
      });
    } catch (error: any) {
      console.error("Reports error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Vendas Directas REST
  app.get("/api/vendas", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await getCollectionForCompany<Venda>("vendas", req.authUser!.companyId);
      list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      res.json(list);
    } catch (error: any) {
      console.error("Error fetching sales:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/vendas", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const { clienteId, clienteName, items, totalAmount, receivedAmount, change, method, splitPayments, sellerId, sellerName, observations, garantia } = req.body;

      if (!items || items.length === 0) {
        return res.status(400).json({ message: "A venda deve conter pelo menos um item." });
      }

      for (const item of items) {
        const p = await getDocument<Produto>("produtos", item.productId);
        if (!p || !belongsToCompany(p, companyId)) {
          return res.status(400).json({ message: `Produto ${item.name} não encontrado.` });
        }
        if (p.stock < item.quantity) {
          return res.status(400).json({ message: `Estoque insuficiente para o produto ${item.name}. Disponível: ${p.stock}` });
        }
      }

      for (const item of items) {
        const p = await getDocument<Produto>("produtos", item.productId);
        if (p && belongsToCompany(p, companyId)) {
          p.stock = Math.max(0, p.stock - item.quantity);
          await setDocument("produtos", p.id, p);
        }
      }

      const vendaId = "vend-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newVenda: any = {
        id: vendaId,
        companyId,
        createdBy: req.authUser!.id,
        clienteId: clienteId || null,
        clienteName: clienteName || "Consumidor Final",
        items,
        totalAmount,
        receivedAmount,
        change,
        method,
        splitPayments: splitPayments || null,
        date: new Date().toISOString(),
        sellerId: sellerId || req.authUser!.id,
        sellerName: sellerName || req.authUser!.name || "Balcão",
        observations: observations || "",
        garantia: garantia || "Garantia de 90 dias (3 meses)",
        status: "finalizada"
      };

      await setDocument("vendas", vendaId, newVenda);

      const payId = "pay-venda-" + Date.now() + "-" + crypto.randomBytes(2).toString("hex");
      const newPayment: any = {
        id: payId,
        companyId,
        createdBy: req.authUser!.id,
        vendaId,
        isVendaDirecta: true,
        totalAmount,
        receivedAmount,
        change,
        method,
        splitPayments: splitPayments || null,
        date: new Date().toISOString()
      };
      await setDocument("pagamentos", payId, newPayment);

      await scheduleFeedbackForVenda(newVenda, companyId);

      res.status(201).json({ success: true, venda: newVenda, payment: newPayment });
    } catch (error: any) {
      console.error("Error creating direct sale:", error);
      res.status(500).json({ error: error.message, message: error.message });
    }
  });

  app.get("/api/vendas/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const item = await getDocument<Venda>("vendas", req.params.id);
      if (!item) return res.status(404).json({ error: "Venda não encontrada" });
      if (!belongsToCompany(item, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      res.json(item);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/vendas/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const existing = await getDocument<Venda>("vendas", id);
      if (!existing) return res.status(404).json({ message: "Venda não encontrada" });
      if (!belongsToCompany(existing, req.authUser!.companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }

      const updated = {
        ...existing,
        ...req.body,
        id,
        companyId: resolveEffectiveCompanyId(existing)
      };
      await setDocument("vendas", id, updated);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Estorno / Devolução de Venda
  app.post("/api/vendas/:id/estorno", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const id = req.params.id;
      const { reason = "Devolução de Mercadoria", returnStock = true, createSangria = true } = req.body;
      const venda = await getDocument<Venda>("vendas", id);
      if (!venda) return res.status(404).json({ error: "Venda não encontrada" });
      if (!belongsToCompany(venda, companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }

      if (venda.status === "estornada") {
        return res.status(400).json({ error: "Esta venda já foi estornada anteriormente." });
      }

      if (returnStock && venda.items && venda.items.length > 0) {
        for (const item of venda.items) {
          if (item.productId) {
            const p = await getDocument<Produto>("produtos", item.productId);
            if (p && belongsToCompany(p, companyId)) {
              p.stock = (Number(p.stock) || 0) + (Number(item.quantity) || 1);
              await setDocument("produtos", p.id, p);
            }
          }
        }
      }

      venda.status = "estornada";
      venda.estornoReason = reason;
      venda.estornoDate = new Date().toISOString();
      await setDocument("vendas", id, venda);

      let createdDespesa: any = null;
      if (createSangria) {
        const despId = "d-estorno-" + Date.now();
        createdDespesa = {
          id: despId,
          companyId,
          createdBy: req.authUser!.id,
          description: `Estorno/Devolução: ${reason} (Venda #${id})`,
          amount: Number(venda.totalAmount) || 0,
          date: new Date().toISOString()
        };
        await setDocument("despesas", despId, createdDespesa);
      }

      res.json({
        success: true,
        message: "Venda estornada com sucesso!",
        venda,
        despesa: createdDespesa
      });
    } catch (error: any) {
      console.error("Error refunding sale:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Delete Venda (Hard delete with stock restoration if needed)
  app.delete("/api/vendas/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const id = req.params.id;
      const { returnStock = true } = req.body || {};
      const venda = await getDocument<Venda>("vendas", id);
      if (!venda) return res.status(404).json({ error: "Venda não encontrada" });
      if (!belongsToCompany(venda, companyId)) {
        return res.status(403).json({ error: "Acesso negado." });
      }
      
      if (returnStock && venda.status !== "estornada" && venda.items) {
        for (const item of venda.items) {
          if (item.productId) {
            const p = await getDocument<Produto>("produtos", item.productId);
            if (p && belongsToCompany(p, companyId)) {
              p.stock = (Number(p.stock) || 0) + (Number(item.quantity) || 1);
              await setDocument("produtos", p.id, p);
            }
          }
        }
      }

      await deleteDocument("vendas", id);
      res.json({ success: true, message: "Venda removida com sucesso!" });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Admin clear test data endpoint (strictly scoped to the authenticated admin's companyId!)
  app.post("/api/admin/clear-test-data", requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const companyId = req.authUser!.companyId;
      const collections = [
        "clientes",
        "atendimentos",
        "servicos",
        "produtos",
        "despesas",
        "convenios",
        "marcas",
        "itens",
        "pagamentos",
        "vendas",
        "checklists",
        "agendamentos",
        "feedbacks"
      ];
      
      for (const col of collections) {
        const colRef = collection(db, col);
        const snapshot = await getDocs(colRef);
        for (const docSnap of snapshot.docs) {
          const data = docSnap.data();
          if (belongsToCompany(data, companyId)) {
            await deleteDoc(doc(db, col, docSnap.id));
          }
        }
      }
      
      const configRef = doc(db, "config", getConfigDocId("main", companyId));
      await setDoc(configRef, convertToFirestore({
        nextControlNumber: 1,
        printerConfigured: false,
        hasBeenCleared: true,
        companyId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: req.authUser!.id
      }));
      
      res.json({ success: true, message: "Os dados desta loja foram zerados e o contador de OS foi resetado para 0001." });
    } catch (error: any) {
      console.error("Error clearing database:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // ==========================================================
  // SUPER ADMIN ROUTES (Exclusive to michel.lima20000@gmail.com)
  // ==========================================================

  app.get("/api/super-admin/accounts", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const [allUsers, allCompanies, allAtendimentos, allClientes] = await Promise.all([
        getCollection<any>("users"),
        getCollection<any>("companies"),
        getCollection<any>("atendimentos"),
        getCollection<any>("clientes")
      ]);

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
          const paymentNoticeVal = owner.paymentNotice || comp?.paymentNotice || null;

          const ownerEmployees = grp.admins.length <= 1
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
            paymentNotice: paymentNoticeVal,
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

      // Sort: master first, pendente next, recent first
      accounts.sort((a, b) => {
        if (a.isMasterStore && !b.isMasterStore) return -1;
        if (!a.isMasterStore && b.isMasterStore) return 1;
        if (a.status === "pendente" && b.status !== "pendente") return -1;
        if (a.status !== "pendente" && b.status === "pendente") return 1;
        return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
      });

      res.json({ accounts });
    } catch (error: any) {
      console.error("Super admin list accounts error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/super-admin/billing-config", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const config = await getSuperAdminBillingConfig();
      res.json({ config });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/super-admin/billing-config", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const current = await getSuperAdminBillingConfig();
      const parsedDefault = parseCurrencyInput(req.body?.defaultMonthlyAmount);
      const updated: BillingConfig = {
        pixKey: String(req.body?.pixKey ?? current.pixKey).trim(),
        pixKeyType: req.body?.pixKeyType || current.pixKeyType || "email",
        receiverName: String(req.body?.receiverName ?? current.receiverName).trim() || "Michel Lima",
        receiverCity: String(req.body?.receiverCity ?? current.receiverCity).trim() || "SAO PAULO",
        defaultMonthlyAmount: parsedDefault !== null && parsedDefault > 0 ? parsedDefault : current.defaultMonthlyAmount,
        reminderDays: Math.max(1, Math.min(30, Math.round(Number(req.body?.reminderDays ?? current.reminderDays) || 5))),
        whatsapp: String(req.body?.whatsapp ?? current.whatsapp ?? "").trim(),
        instructions: String(req.body?.instructions ?? current.instructions ?? "").trim(),
        updatedAt: new Date().toISOString()
      };
      if (!updated.pixKey) {
        return res.status(400).json({ error: "Informe uma Chave PIX válida para cobrança." });
      }
      await setDoc(doc(db, "config", "super_admin_billing"), convertToFirestore(updated));
      res.json({ success: true, config: updated, message: "Configuração de PIX para cobrança salva com sucesso!" });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/super-admin/accounts/:userId/activate", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.params.userId;
      const existingUser = await getDocument<any>("users", userId);
      if (!existingUser) return res.status(404).json({ error: "Conta não encontrada." });

      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower)) {
        return res.status(400).json({ error: "A conta do Administrador Supremo já tem acesso vitalício permanente." });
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
        recordPayment = true,
        fromNow
      } = req.body || {};

      const now = new Date();
      const nowIso = now.toISOString();
      const todayBr = getTodayBrazilDateStr(now);
      const companyId = resolveUserCompanyId(existingUser);
      const isSharedPrincipal = companyId === DEFAULT_COMPANY_ID;
      const existingCompany = !isSharedPrincipal ? await getDocument<any>("companies", companyId) : null;

      // Exact calendar date the customer made the PIX payment (defaults to today in Brazil)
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
          return res.status(400).json({ error: "Data de vencimento inválida." });
        }
        nextExpiresDate = targetDateStr;
        nextExpiresAt = dateStrToBrazilEndOfDayIso(targetDateStr);
        daysPaidNum = Math.max(0, diffCalendarDays(payDateStr, targetDateStr));
      } else if (mode === "monthly") {
        const numMonths = Math.max(1, Math.min(60, Math.round(Number(months) || 1)));
        const currentExpDateStr = extractCalendarDateStr(
          existingUser.expiresDate || existingCompany?.expiresDate || existingUser.expiresAt || existingCompany?.expiresAt
        );
        const baseDateStr =
          !fromNow && currentExpDateStr && diffCalendarDays(todayBr, currentExpDateStr) > 0 && diffCalendarDays(payDateStr, currentExpDateStr) > 0
            ? payDateStr
            : payDateStr;
        // Always calculate from the payment date when paymentDate is provided, preserving exact same day of month (e.g. 30/11 -> 30/12)
        nextExpiresDate = addMonthsSameDay(baseDateStr, numMonths);
        nextExpiresAt = dateStrToBrazilEndOfDayIso(nextExpiresDate);
        daysPaidNum = Math.max(1, diffCalendarDays(baseDateStr, nextExpiresDate));
      } else {
        const numDays = Math.max(1, Math.min(3650, Math.round(Number(days) || 30)));
        daysPaidNum = numDays;
        const currentExpDateStr = extractCalendarDateStr(
          existingUser.expiresDate || existingCompany?.expiresDate || existingUser.expiresAt || existingCompany?.expiresAt
        );
        const baseDateStr =
          !fromNow && mode === "renew" && currentExpDateStr && diffCalendarDays(todayBr, currentExpDateStr) > 0
            ? currentExpDateStr
            : payDateStr;
        nextExpiresDate = addDaysToDateStr(baseDateStr, numDays);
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
        (existingHistory.length > 0
          ? existingHistory.reduce((acc, item) => acc + (Number(item.amount) || 0), 0)
          : (prevLastAmount !== null && prevLastAmount !== undefined ? Number(prevLastAmount) : 0));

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
          recordedBy: req.authUser!.email
        });
        nextTotalPaid = Math.round((nextTotalPaid + parsedAmount) * 100) / 100;
      }

      const userUpdates: any = {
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
        activatedBy: req.authUser!.email,
        updatedAt: nowIso
      };
      await setDoc(doc(db, "users", userId), convertToFirestore(userUpdates));

      if (!isSharedPrincipal) {
        const storeName = existingCompany?.name || existingUser.companyName || `Assistência de ${existingUser.name || emailLower}`;
        const companyUpdates: any = {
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
          activatedBy: req.authUser!.email,
          createdAt: existingCompany?.createdAt || existingUser.createdAt || nowIso,
          updatedAt: nowIso
        };
        await setDoc(doc(db, "companies", companyId), convertToFirestore(companyUpdates));
      }

      res.json({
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
      });
    } catch (error: any) {
      console.error("Super admin activate error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/super-admin/accounts/:userId/payments", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.params.userId;
      const existingUser = await getDocument<any>("users", userId);
      if (!existingUser) {
        return res.status(404).json({ error: "Conta não encontrada." });
      }
      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower)) {
        return res.status(400).json({ error: "A conta do Administrador Supremo não possui pagamentos." });
      }

      const companyId = resolveUserCompanyId(existingUser);
      const isSharedPrincipal = companyId === DEFAULT_COMPANY_ID;
      const existingCompany = !isSharedPrincipal ? await getDocument<any>("companies", companyId) : null;

      const {
        totalPaid,
        lastPaymentAmount,
        lastPaymentDate,
        paymentNotes,
        paymentHistory
      } = req.body || {};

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
              recordedBy: item?.recordedBy || req.authUser!.email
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
            return res.status(400).json({ error: "Informe um valor total recebido válido (maior ou igual a zero)." });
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
            return res.status(400).json({ error: "Informe um valor do último PIX válido." });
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

      const userUpdates: any = {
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
      await setDoc(doc(db, "users", userId), convertToFirestore(userUpdates));

      if (!isSharedPrincipal) {
        const companyUpdates: any = {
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
        await setDoc(doc(db, "companies", companyId), convertToFirestore(companyUpdates));
      }

      res.json({
        success: true,
        totalPaid: nextTotalPaid,
        lastPaymentAmount: nextLastAmount,
        lastPaymentDateStr: nextLastPayDateStr,
        paymentNotes: nextNotes,
        paymentHistory: nextHistory,
        message: "Valores de pagamento atualizados com sucesso!"
      });
    } catch (error: any) {
      console.error("Super admin edit payments error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/super-admin/accounts/:userId/status", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.params.userId;
      const existingUser = await getDocument<any>("users", userId);
      if (!existingUser) return res.status(404).json({ error: "Conta não encontrada." });

      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower)) {
        return res.status(400).json({ error: "Não é permitido bloquear ou desativar a conta do Administrador Supremo." });
      }

      const rawStatus = String(req.body?.status || "").toLowerCase();
      const nextUserStatus = ["ativo", "pendente", "bloqueado"].includes(rawStatus) ? rawStatus : "bloqueado";
      const nextCompStatus = nextUserStatus === "ativo" ? "active" : nextUserStatus;
      const nowIso = new Date().toISOString();
      const companyId = resolveUserCompanyId(existingUser);

      await setDoc(doc(db, "users", userId), convertToFirestore({
        ...existingUser,
        companyId,
        status: nextUserStatus,
        updatedAt: nowIso
      }));

      if (companyId !== DEFAULT_COMPANY_ID) {
        const existingCompany = await getDocument<any>("companies", companyId);
        await setDoc(doc(db, "companies", companyId), convertToFirestore({
          ...(existingCompany || {}),
          id: companyId,
          name: existingCompany?.name || existingUser.companyName || `Assistência de ${existingUser.name || emailLower}`,
          ownerId: userId,
          ownerEmail: emailLower,
          status: nextCompStatus,
          createdAt: existingCompany?.createdAt || existingUser.createdAt || nowIso,
          updatedAt: nowIso
        }));
      }

      res.json({
        success: true,
        status: nextUserStatus,
        message: nextUserStatus === "ativo"
          ? "Conta reativada com sucesso!"
          : nextUserStatus === "pendente"
            ? "Conta colocada em aguardando ativação."
            : "Conta bloqueada/pausada com sucesso!"
      });
    } catch (error: any) {
      console.error("Super admin status error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/super-admin/accounts/:userId", requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.params.userId;
      const existingUser = await getDocument<any>("users", userId);
      if (!existingUser) return res.status(404).json({ error: "Conta não encontrada." });

      const emailLower = String(existingUser.email || "").trim().toLowerCase();
      if (isSuperAdminEmail(emailLower) || userId === "u-1") {
        return res.status(400).json({ error: "A conta do Administrador Supremo não pode ser removida." });
      }

      await deleteDocument("users", userId);
      res.json({ success: true, message: "Conta removida da listagem de acesso." });
    } catch (error: any) {
      console.error("Super admin delete error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // Serve static uploads
  const uploadDir = path.join(process.cwd(), "public", "uploads");
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  // 404 JSON fallback for unhandled /api/* routes (prevents Vite HTML from crashing API calls)
  app.all("/api/*", (req, res) => {
    res.status(404).json({ error: `Rota de API não encontrada: ${req.method} ${req.path}` });
  });

  // --- Vite Dev Middleware / Static Assets ---
  if (process.env.NODE_ENV !== "production") {
    app.use((req, res, next) => {
      if (req.path === "/dev-sw.js" || req.path === "/sw.js" || req.path === "/registerSW.js") {
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = ((name: string, value: any) => {
          if (name.toLowerCase() === "content-type" && typeof value === "string" && value.includes("text/html")) {
            return origSetHeader(name, "application/javascript; charset=utf-8");
          }
          return origSetHeader(name, value);
        }) as any;
        origSetHeader("Content-Type", "application/javascript; charset=utf-8");
        origSetHeader("Service-Worker-Allowed", "/");
      }
      next();
    });
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".webmanifest")) {
          res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
        } else if (filePath.endsWith("sw.js")) {
          res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          res.setHeader("Service-Worker-Allowed", "/");
        }
      }
    }));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Minha Assistência running on http://localhost:${PORT}`);
  });
}

startServer();
