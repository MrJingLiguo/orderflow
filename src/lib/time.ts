import { useState } from "react";

export const TIME_PRESETS = ["09:00", "12:00", "15:00", "18:00", "21:00"];

export function parseTimes(raw: string): string[] {
  return [...new Set(
    raw
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  )];
}

export function isValidTime(t: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}

export function normalizeClock(value: string): string {
  // Accept "930" or "0930" as "09:30" for very fast input.
  const digits = value.replace(/\D/g, "").slice(0, 4);
  if (/^\d{4}$/.test(digits)) {
    return `${digits.slice(0, 2).padStart(2, "0")}:${digits.slice(2)}`;
  }
  return value;
}

export function useTimeEditor(initial: string[]) {
  const [raw, setRaw] = useState(initial.join(" "));
  const [error, setError] = useState("");

  const commit = (): string[] | null => {
    const times = parseTimes(raw).map(normalizeClock);
    const bad = times.find((t) => !isValidTime(t));
    if (bad) {
      setError(`时间格式不对：${bad}，请用 09:30 这样的写法`);
      return null;
    }
    if (times.length === 0) {
      setError("至少填写一个提醒时间");
      return null;
    }
    setError("");
    return times;
  };

  return { raw, setRaw, error, commit, setError };
}
