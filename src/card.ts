/**
 * The shareable card: one self-contained HTML page that draws a 1080x1350 poster on a canvas,
 * animates it, and saves it as a PNG. Fonts are embedded, so nothing is loaded from the internet.
 *
 * Every number comes from Stats or is labelled as something you told Claude.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Stats } from "./stats.js";

export interface Extra { label: string; value: number }
export interface CardInput { stats: Stats; persona: string; roast: string; extras: Extra[] }

interface Tile { value: number; label: string }

const require = createRequire(import.meta.url);
const font = (file: string) => readFileSync(require.resolve(`@fontsource/${file}`)).toString("base64");
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Best five numbers. Your own extras always make the cut; stats missing from the export never do. */
export function pickTiles(s: Stats, extras: Extra[]): Tile[] {
  const stat = (value: number | null, one: string, many?: string): Tile[] => (value === null ? [] : [{ value, label: plural(value, one, many) }]);
  const fromExport = [
    ...stat(s.likes_sent, "like sent", "likes sent"),
    ...stat(s.matches, "match", "matches"),
    ...stat(s.conversations, "conversation"),
    ...(s.dates ? stat(s.dates, "date") : []),
    ...stat(s.skips, "skip"),
    ...stat(s.messages_sent, "message sent", "messages sent"),
    ...stat(s.removals, "removed or blocked", "removed or blocked"),
  ];
  const mine = extras.map((e) => ({ value: e.value, label: e.label }));
  const taken = new Set(mine.map((e) => e.label.toLowerCase()));
  return [...fromExport.filter((t) => !taken.has(t.label)).slice(0, 5 - mine.length), ...mine];
}

function pickFacts(s: Stats): { label: string; value: string }[] {
  const facts: { label: string; value: string }[] = [];
  if (s.prime_time) facts.push({ label: "Prime time", value: s.prime_time.label });
  if (s.longest_conversation > 1) facts.push({ label: "Most messages to one person", value: String(s.longest_conversation) });
  if (s.longest_silence && s.longest_silence.days >= 14)
    facts.push({ label: "Longest disappearance", value: `${s.longest_silence.days} days, back ${shortDate(s.longest_silence.to)}` });
  if (s.one_message_conversations) facts.push({ label: "Sent one message, then nothing", value: `${s.one_message_conversations} ${plural(s.one_message_conversations, "chat")}` });
  if (s.top_emoji) facts.push({ label: "Signature emoji", value: `${s.top_emoji.emoji} x${s.top_emoji.count}` });
  facts.push({ label: "Longest streak on the app", value: `${s.longest_streak_days} ${plural(s.longest_streak_days, "day")}` });
  return facts.slice(0, 3);
}

export function renderCard({ stats, persona, roast, extras }: CardInput): string {
  const data = {
    period: stats.period,
    persona,
    roast,
    tiles: pickTiles(stats, extras),
    facts: pickFacts(stats),
    months: stats.by_month.slice(-12).map((m) => ({
      label: new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }),
      value: stats.likes_sent === null ? m.messages : m.likes,
    })),
    barLabel: stats.likes_sent === null ? "Messages by month" : "Likes by month",
    footnote: extras.length ? `Self-reported: ${extras.map((e) => e.label).join(", ")}. The rest is from my Hinge export.` : "From my Hinge export.",
  };
  // "<" is escaped so no label can close the script tag.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const alt = `Dating Wrapped, ${data.period}. ${persona}. ${roast} ${data.tiles.map((t) => `${t.value} ${t.label}`).join(", ")}.`;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dating Wrapped ${esc(data.period)}</title>
<style>
  @font-face{font-family:Bowlby;src:url(data:font/woff2;base64,${font("bowlby-one/files/bowlby-one-latin-400-normal.woff2")})}
  @font-face{font-family:DM;font-weight:400;src:url(data:font/woff2;base64,${font("dm-sans/files/dm-sans-latin-400-normal.woff2")})}
  @font-face{font-family:DM;font-weight:700;src:url(data:font/woff2;base64,${font("dm-sans/files/dm-sans-latin-700-normal.woff2")})}
  html,body{margin:0;background:#2a0716;min-height:100%}
  body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;min-height:100vh;box-sizing:border-box;padding:16px}
  canvas{display:block;height:min(calc(100vh - 92px),calc((100vw - 32px)*1.25));aspect-ratio:4/5}
  button{font:700 16px DM,system-ui,sans-serif;padding:11px 20px;border:0;border-radius:6px;background:#ffc84a;color:#4a0d24;cursor:pointer}
  button+button{background:transparent;color:#ffe9d2;box-shadow:inset 0 0 0 2px #7d2a4a}
  button:focus-visible{outline:3px solid #fff;outline-offset:2px}
</style></head><body>
<canvas id="card" width="1080" height="1350" role="img" aria-label="${esc(alt)}"></canvas>
<div><button id="save">Save as PNG</button> <button id="replay">Replay</button></div>
<script>
const D = ${json};
const C = { red:"#ee4b2b", cream:"#fff1dc", pink:"#ffa3c4", wine:"#4a0d24", butter:"#ffc84a" };
const cv = document.getElementById("card"), x = cv.getContext("2d");
const W = 1080, H = 1350, M = 56;
const DISPLAY = "Bowlby, 'Arial Black', sans-serif", BODY = "DM, system-ui, sans-serif";
const clamp = (n) => Math.max(0, Math.min(1, n));
const ease = (n) => 1 - Math.pow(1 - clamp(n), 3);
const text = (s, px, py, font, color, align = "left") => { x.font = font; x.fillStyle = color; x.textAlign = align; x.fillText(s, px, py); };

function wrap(s, font, max) {
  x.font = font;
  const lines = [""];
  for (const w of s.split(/\\s+/)) {
    const next = lines[lines.length - 1] ? lines[lines.length - 1] + " " + w : w;
    if (x.measureText(next).width <= max || !lines[lines.length - 1]) lines[lines.length - 1] = next;
    else lines.push(w);
  }
  return lines;
}
// Largest size at which the text fits the box, so long personas and big numbers never overflow.
function fit(s, fam, max, maxLines, size, min) {
  for (; size > min; size -= 2) {
    const lines = wrap(s, size + "px " + fam, max);
    if (lines.length <= maxLines && lines.every((l) => x.measureText(l).width <= max)) return { lines, size };
  }
  return { lines: wrap(s, min + "px " + fam, max).slice(0, maxLines), size: min };
}

// This font puts a big gap around "1", so space digits by their actual shapes.
function number(s, px, py, size, color) {
  for (const ch of s) {
    x.font = size + "px " + DISPLAY; x.textAlign = "left";
    const m = x.measureText(ch);
    text(ch, px + m.actualBoundingBoxLeft, py, x.font, color);
    px += m.actualBoundingBoxLeft + m.actualBoundingBoxRight + size * 0.035;
  }
}

function tile(t, l, top, w, h, bg, fg, p) {
  x.fillStyle = bg; x.fillRect(l, top, w, h);
  if (p <= 0) return;
  const full = t.value.toLocaleString("en-US");
  const n = fit(full, DISPLAY, w - 56, 1, Math.min(150, h * 0.6), 30);
  number(Math.round(t.value * ease(p)).toLocaleString("en-US"), l + 28, top + h - 72, n.size, fg);
  const lab = fit(t.label, "DM", w - 56, 1, 32, 16);
  text(lab.lines[0], l + 28, top + h - 28, "700 " + (lab.size - 1) + "px " + BODY, fg);
}

function draw(t) {
  x.fillStyle = C.red; x.fillRect(0, 0, W, H);
  // --- header
  text("DATING WRAPPED", M, 92, "34px " + DISPLAY, C.cream);
  text(D.period.toUpperCase(), W - M, 92, "34px " + DISPLAY, C.butter, "right");
  const head = ease(t / 0.18);
  x.save(); x.globalAlpha = head; x.translate(0, (1 - head) * 40);
  // The heading and roast share 392px of height, so shrink the heading until both fit.
  let p, r, cap = 112;
  do {
    p = fit(D.persona, DISPLAY, W - M * 2, 2, cap, 44);
    r = fit(D.roast, BODY, W - M * 2, 3, 36, 26);
    cap -= 6;
  } while (cap > 44 && p.lines.length * p.size * 1.04 + r.lines.length * r.size * 1.3 > 336);
  let y = 118;
  for (const l of p.lines) { y += p.size * 1.04; text(l, M, y, p.size + "px " + DISPLAY, C.cream); }
  y += 24;
  for (const l of r.lines) { y += r.size * 1.3; text(l, M, y, r.size + "px " + BODY, C.cream); }
  x.restore();

  // --- number tiles: 2 big on top, up to 3 below, edge to edge
  const T = D.tiles, top = 510, rowA = 230, rowB = 190;
  const skin = [[C.butter, C.wine], [C.pink, C.wine], [C.cream, C.wine], [C.wine, C.pink], [C.cream, C.red]];
  const first = T.slice(0, 2), rest = T.slice(2);
  let l = 0;
  first.forEach((q, i) => { const w = first.length === 1 ? W : i ? W * 0.44 : W * 0.56; tile(q, l, top, w, rowA, ...skin[i], (t - 0.18 - i * 0.08) / 0.2); l += w; });
  rest.forEach((q, i) => { const w = W / rest.length; tile(q, i * w, top + rowA, w + 1, rowB, ...skin[i + 2], (t - 0.34 - i * 0.07) / 0.2); });

  // --- month bars
  const by = top + rowA + (rest.length ? rowB : 0), bh = 246;
  x.fillStyle = C.red; x.fillRect(0, by, W, H - by);
  text(D.barLabel, M, by + 46, "700 26px " + BODY, C.cream);
  const max = Math.max(1, ...D.months.map((m) => m.value)), step = (W - M * 2) / D.months.length;
  const peak = D.months.findIndex((m) => m.value === max);
  D.months.forEach((m, i) => {
    const h = (m.value / max) * (bh - 136) * ease((t - 0.55 - i * 0.015) / 0.18), px = M + i * step, base = by + bh - 45;
    x.fillStyle = i === peak ? C.butter : C.cream;
    x.fillRect(px + 5, base - Math.max(h, 3), step - 10, Math.max(h, 3));
    text(m.label, px + step / 2, base + 27, "400 21px " + BODY, C.cream, "center");
    if (t > 0.8) text(String(m.value), px + step / 2, base - Math.max(h, 3) - 9, "700 21px " + BODY, C.cream, "center");
  });

  // --- facts
  const fy = by + bh, fh = H - fy;
  x.fillStyle = C.wine; x.fillRect(0, fy, W, fh);
  const fw = (W - M * 2) / D.facts.length;
  x.globalAlpha = ease((t - 0.8) / 0.18);
  D.facts.forEach((f, i) => {
    const px = M + i * fw;
    const a = fit(f.label, BODY, fw - 24, 1, 22, 14); text(a.lines[0], px, fy + 48, a.size + "px " + BODY, C.pink);
    const b = fit(f.value, "DM", fw - 34, 1, 34, 16); text(b.lines[0], px, fy + 90, "700 " + (b.size - 1) + "px " + BODY, C.cream);
  });
  const note = fit(D.footnote, BODY, W - M * 2, 1, 20, 14);
  text(note.lines[0], M, H - 28, note.size + "px " + BODY, C.pink);
  x.globalAlpha = 1;
}

let raf;
function play() {
  cancelAnimationFrame(raf);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || location.hash === "#still") return draw(1);
  const start = performance.now(), run = (now) => { const t = clamp((now - start) / 4500); draw(t); if (t < 1) raf = requestAnimationFrame(run); };
  raf = requestAnimationFrame(run);
}
document.getElementById("replay").onclick = play;
document.getElementById("save").onclick = () => {
  cancelAnimationFrame(raf); draw(1);
  cv.toBlob((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "dating-wrapped-" + D.period.toLowerCase().replace(/\\s+/g, "-") + ".png"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
};
Promise.all(["40px Bowlby", "400 20px DM", "700 20px DM"].map((f) => document.fonts.load(f))).finally(play);
</script></body></html>`;
}
