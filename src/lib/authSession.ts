import { User } from "../types";

const SESSION_USER_KEY = "user_session";
const SESSION_TOKEN_KEY = "user_token";

function loadStoredUser(): User | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(SESSION_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.id ? (parsed as User) : null;
  } catch {
    return null;
  }
}

function loadStoredToken(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(SESSION_TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

let inMemoryUser: User | null = loadStoredUser();
let inMemoryToken: string | null = loadStoredToken();

export function setAuthSession(user: User, token: string): void {
  inMemoryUser = user;
  inMemoryToken = token;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SESSION_USER_KEY, JSON.stringify(user));
      if (token) {
        localStorage.setItem(SESSION_TOKEN_KEY, token);
      }
    }
  } catch {}
}

export function clearAuthSession(): void {
  inMemoryUser = null;
  inMemoryToken = null;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(SESSION_USER_KEY);
      localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {}
}

export function getAuthToken(): string | null {
  if (!inMemoryToken) {
    inMemoryToken = loadStoredToken();
  }
  return inMemoryToken;
}

export function getAuthUser(): User | null {
  if (!inMemoryUser) {
    inMemoryUser = loadStoredUser();
  }
  return inMemoryUser;
}

export function getActiveCompanyId(): string {
  const user = getAuthUser();
  return user?.companyId || "comp-principal";
}
