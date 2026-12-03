import { User } from "../types";

let inMemoryToken: string | null = null;
let inMemoryUser: User | null = null;

export function setAuthSession(user: User, token: string): void {
  inMemoryUser = user;
  inMemoryToken = token;
}

export function clearAuthSession(): void {
  inMemoryUser = null;
  inMemoryToken = null;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function getAuthUser(): User | null {
  return inMemoryUser;
}

export function getActiveCompanyId(): string {
  return inMemoryUser?.companyId || "comp-principal";
}
