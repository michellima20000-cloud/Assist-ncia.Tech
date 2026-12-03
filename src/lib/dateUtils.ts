export const BRAZIL_TIMEZONE = "America/Sao_Paulo";

function formatPartsBrazilYMD(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: BRAZIL_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const y = parts.find(p => p.type === "year")?.value;
    const m = parts.find(p => p.type === "month")?.value;
    const d = parts.find(p => p.type === "day")?.value;
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  } catch {
    // Fallback below
  }
  const br = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return br.toISOString().slice(0, 10);
}

export function getTodayBrazilDateStr(now: Date = new Date()): string {
  return formatPartsBrazilYMD(now);
}

export function extractCalendarDateStr(input?: string | null): string | null {
  if (!input) return null;
  const raw = String(input).trim();
  if (!raw) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }

  const brMatch = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }

  const parsed = new Date(raw);
  if (isNaN(parsed.getTime())) return null;

  return formatPartsBrazilYMD(parsed);
}

export function addMonthsSameDay(dateStr: string, months: number): string {
  const clean = extractCalendarDateStr(dateStr) || getTodayBrazilDateStr();
  const [y, m, d] = clean.split("-").map(Number);
  const targetTotalMonths = (y * 12) + (m - 1) + Math.trunc(months);
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonthIndex = targetTotalMonths % 12;
  // Get last day of target month to handle edge cases like Jan 31 -> Feb 28
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(d, lastDayOfTargetMonth);
  const dt = new Date(Date.UTC(targetYear, targetMonthIndex, targetDay));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const clean = extractCalendarDateStr(dateStr) || getTodayBrazilDateStr();
  const [y, m, d] = clean.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Math.trunc(days)));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function dateStrToBrazilEndOfDayIso(dateStr: string): string {
  const clean = extractCalendarDateStr(dateStr) || getTodayBrazilDateStr();
  const [y, m, d] = clean.split("-").map(Number);
  // 23:59:59.999 BRT (UTC-3) = 02:59:59.999 UTC of next day (UTC hour 26)
  return new Date(Date.UTC(y, m - 1, d, 26, 59, 59, 999)).toISOString();
}

export function dateStrToNoonUtcIso(dateStr: string): string {
  const clean = extractCalendarDateStr(dateStr) || getTodayBrazilDateStr();
  const [y, m, d] = clean.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0, 0)).toISOString();
}

export function diffCalendarDays(fromDateStr: string, toDateStr: string): number {
  const f = extractCalendarDateStr(fromDateStr);
  const t = extractCalendarDateStr(toDateStr);
  if (!f || !t) return 0;
  const [y1, m1, d1] = f.split("-").map(Number);
  const [y2, m2, d2] = t.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function getDaysRemainingFromExpiration(
  expiresDateOrIso?: string | null,
  explicitDateStr?: string | null
): { daysRemaining: number | null; isExpired: boolean; expiresDateStr: string | null } {
  const expiresDateStr = extractCalendarDateStr(explicitDateStr || expiresDateOrIso);
  if (!expiresDateStr) {
    return { daysRemaining: null, isExpired: false, expiresDateStr: null };
  }
  const todayBr = getTodayBrazilDateStr();
  const daysRemaining = diffCalendarDays(todayBr, expiresDateStr);
  return {
    daysRemaining,
    isExpired: daysRemaining < 0,
    expiresDateStr
  };
}

export function formatDateStrBR(input?: string | null): string {
  const dateStr = extractCalendarDateStr(input);
  if (!dateStr) return "—";
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}/${y}`;
}

export function parseCurrencyInput(val: any): number | null {
  if (val === undefined || val === null) return null;
  if (typeof val === "number") {
    return isFinite(val) ? Math.round(val * 100) / 100 : null;
  }
  let s = String(val).trim();
  if (!s) return null;
  s = s.replace(/[R$\s]/g, "");
  if (s.includes(",") && s.includes(".")) {
    // Brazilian format e.g. 1.250,90
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (s.includes(",")) {
    s = s.replace(",", ".");
  }
  const num = Number(s);
  if (!isFinite(num) || isNaN(num)) return null;
  return Math.round(num * 100) / 100;
}
