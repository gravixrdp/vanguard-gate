const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

export function escapeHtml(value: string | null | undefined): string {
  return String(value ?? "").replace(/[&<>"]/g, (char) => HTML_ESCAPES[char] ?? char);
}

export const DIVIDER = "──────────────";

export function b(value: string | null | undefined): string {
  return `<b>${escapeHtml(value)}</b>`;
}

export function code(value: string | number): string {
  return `<code>${escapeHtml(String(value))}</code>`;
}

export function muted(value: string): string {
  return `<i>${escapeHtml(value)}</i>`;
}

export function quote(value: string): string {
  return `<blockquote>${value}</blockquote>`;
}

export interface CardBlock {
  heading?: string;
  lines: string[];
}

export interface CardSpec {
  brand?: string;
  title: string;
  subtitle?: string;
  blocks?: CardBlock[];
  footnote?: string;
  body?: string;
}

export function renderCard(spec: CardSpec): string {
  const brand = (spec.brand ?? "VANGUARD").toUpperCase();
  const parts: string[] = [`${b(brand)} · ${escapeHtml("ACCESS CONTROL")}`, DIVIDER, `${b(spec.title)}`];
  if (spec.subtitle) parts.push(escapeHtml(spec.subtitle));
  if (spec.body) parts.push("", spec.body);
  for (const block of spec.blocks ?? []) {
    parts.push("");
    if (block.heading) parts.push(escapeHtml(block.heading.toUpperCase()));
    parts.push(...block.lines);
  }
  if (spec.footnote) parts.push("", muted(spec.footnote));
  return parts.join("\n");
}

export function formatCount(value: number, total?: number): string {
  return total === undefined ? code(value) : `${code(value)} / ${code(total)}`;
}

export function humanStatus(ok: boolean): string {
  return ok ? "COMPLETE" : "PENDING";
}

export function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

export function relativeTime(from: Date, now = new Date()): string {
  const diffSeconds = Math.round((now.getTime() - from.getTime()) / 1000);
  if (diffSeconds < 60) return "just now";
  const minutes = Math.round(diffSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

export function percent(part: number, total: number): string {
  if (total <= 0) return "0%";
  return `${Math.round((part / total) * 100)}%`;
}
