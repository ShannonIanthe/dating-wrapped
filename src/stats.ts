/** Turns activity events into Wrapped stats. Only totals leave this file, never message text. */

import type { Activity } from "./load.js";

export interface Stats {
  // null = the export doesn't contain that file or field, which is not the same as zero.
  period: string; // "2026" or "All time"
  first_day: string;
  last_day: string;
  likes_sent: number | null;
  likes_with_comment_pct: number | null;
  roses_sent: number | null;
  skips: number | null;
  likes_per_100_profiles: number | null;
  removals: number | null;
  conversations: number | null;
  messages_sent: number | null;
  longest_conversation: number; // your messages only
  one_message_conversations: number;
  opener_hey_pct: number | null;
  haha_count: number;
  top_emoji: { emoji: string; count: number } | null;
  prime_time: { weekday: string; hour: number; label: string } | null;
  late_night_pct: number; // 11pm to 4am
  busiest_day: { date: string; actions: number };
  longest_streak_days: number;
  longest_silence: { days: number; from: string; to: string } | null;
  by_month: { month: string; likes: number; messages: number }[];
  // Older JSON exports only.
  matches: number | null;
  like_to_match_pct: number | null;
  they_liked_first: number | null;
  dates: number | null;
}

const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
export const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;

/** Local calendar parts for a timestamp, so "11pm" means 11pm for you and not 11pm UTC. */
function clock(timeZone?: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  return (at: number) => {
    const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
  };
}

const allTimes = (a: Activity) => [
  ...a.likes.map((l) => l.at), ...a.skips, ...a.removals, ...a.messages.map((m) => m.at),
  ...(a.roses ?? []), ...(a.matches ?? []).map((m) => m.at), ...(a.dates ?? []),
];

export function yearsIn(a: Activity, timeZone?: string): number[] {
  const local = clock(timeZone);
  return [...new Set(allTimes(a).map((t) => Number(local(t).day.slice(0, 4))))].sort((x, y) => x - y);
}

export function computeStats(a: Activity, year: number | "all", timeZone?: string): Stats {
  const local = clock(timeZone);
  const within = (at: number) => year === "all" || local(at).day.startsWith(`${year}-`);

  const likes = a.likes.filter((l) => within(l.at));
  const skips = a.skips.filter(within);
  const removals = a.removals.filter(within);
  const roses = a.roses?.filter(within) ?? null;
  const messages = a.messages.filter((m) => within(m.at)).sort((x, y) => x.at - y.at);
  const matches = a.matches?.filter((m) => within(m.at)) ?? null;

  // Things you did on the app. Matches and "we met" answers aren't you swiping at midnight.
  const actions = [...likes.map((l) => l.at), ...skips, ...(roses ?? []), ...messages.map((m) => m.at)].map(local);
  if (!actions.length) throw new Error(`No activity in ${year === "all" ? "this export" : year}. Years with data: ${yearsIn(a, timeZone).join(", ") || "none"}.`);

  // --- when
  const perDay = new Map<string, number>();
  const perSlot = new Map<string, number>();
  for (const { day, hour } of actions) {
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    const slot = `${new Date(`${day}T00:00:00Z`).getUTCDay()}|${hour}`;
    perSlot.set(slot, (perSlot.get(slot) ?? 0) + 1);
  }
  const days = [...perDay.keys()].sort();
  const top = <K>(m: Map<K, number>) => [...m].reduce((best, x) => (x[1] > best[1] ? x : best));
  const [busiest, busiestCount] = top(perDay);
  const [wd, hr] = top(perSlot)[0].split("|").map(Number);

  let streak = 1, longestStreak = 1;
  let silence: Stats["longest_silence"] = null;
  for (let i = 1; i < days.length; i++) {
    const gap = Math.round((Date.parse(days[i]) - Date.parse(days[i - 1])) / DAY);
    streak = gap === 1 ? streak + 1 : 1;
    longestStreak = Math.max(longestStreak, streak);
    if (gap > 1 && gap - 1 > (silence?.days ?? 0)) silence = { days: gap - 1, from: days[i - 1], to: days[i] };
  }

  // --- what you said (counted here, never returned)
  const convos = new Map<string, number>();
  const emoji = new Map<string, number>();
  let haha = 0;
  for (const m of messages) {
    convos.set(m.conversation, (convos.get(m.conversation) ?? 0) + 1);
    if (/\b(?:(?:ha){2,}h?|lol|lmao|ja(?:ja)+)\b/i.test(m.text)) haha++;
    for (const [e] of m.text.matchAll(/\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*/gu)) emoji.set(e, (emoji.get(e) ?? 0) + 1);
  }
  // True openers come from the whole export: a chat begun last December didn't open in January.
  const openers = new Map<string, Activity["messages"][number]>();
  for (const m of a.messages) if (!openers.has(m.conversation) || m.at < openers.get(m.conversation)!.at) openers.set(m.conversation, m);
  const opened = [...openers.values()].filter((m) => within(m.at));
  const hey = opened.filter((m) => /^\W*(?:he+y+|hi+|hello|hola)\b/i.test(m.text)).length;
  const totals = new Map<string, number>();
  for (const m of a.messages) totals.set(m.conversation, (totals.get(m.conversation) ?? 0) + 1);

  // --- month by month, with empty months kept because the gaps are the best part
  const months = new Map<string, { likes: number; messages: number }>();
  const [y0, m0] = (year === "all" ? days[0] : `${year}-01`).split("-").map(Number);
  const end = days[days.length - 1].slice(0, 7);
  for (let d = new Date(Date.UTC(y0, m0 - 1, 1)); d.toISOString().slice(0, 7) <= end; d.setUTCMonth(d.getUTCMonth() + 1))
    months.set(d.toISOString().slice(0, 7), { likes: 0, messages: 0 });
  for (const l of likes) months.get(local(l.at).day.slice(0, 7))!.likes++;
  for (const m of messages) months.get(local(m.at).day.slice(0, 7))!.messages++;

  const has = (file: string) => !a.missingFiles.includes(file);
  const chats = has("chat_message.csv");
  const swipes = has("match_likes.csv") && has("match_skips.csv");
  const likesThatMatched = a.likesThatMatched?.filter(within).length ?? null;
  return {
    period: year === "all" ? "All time" : String(year),
    first_day: days[0],
    last_day: days[days.length - 1],
    likes_sent: has("match_likes.csv") ? likes.length : null,
    likes_with_comment_pct: pct(likes.filter((l) => l.withComment).length, likes.length),
    roses_sent: roses?.length ?? null,
    skips: has("match_skips.csv") ? skips.length : null,
    likes_per_100_profiles: swipes ? pct(likes.length, likes.length + skips.length) : null,
    removals: has("match_blocks.csv") ? removals.length : null,
    conversations: chats ? convos.size : null,
    messages_sent: chats ? messages.length : null,
    longest_conversation: Math.max(0, ...convos.values()),
    one_message_conversations: opened.filter((m) => totals.get(m.conversation) === 1).length,
    opener_hey_pct: pct(hey, opened.length),
    haha_count: haha,
    top_emoji: emoji.size ? { emoji: top(emoji)[0], count: top(emoji)[1] } : null,
    prime_time: { weekday: WEEKDAYS[wd], hour: hr, label: `${WEEKDAYS[wd]}s at ${hourLabel(hr)}` },
    late_night_pct: pct(actions.filter((x) => x.hour >= 23 || x.hour < 4).length, actions.length) ?? 0,
    busiest_day: { date: busiest, actions: busiestCount },
    longest_streak_days: longestStreak,
    longest_silence: silence,
    by_month: [...months].map(([month, v]) => ({ month, ...v })),
    matches: matches?.length ?? null,
    like_to_match_pct: likesThatMatched === null ? null : pct(likesThatMatched, likes.length),
    they_liked_first: matches?.filter((m) => !m.youLikedFirst).length ?? null,
    dates: a.dates?.filter(within).length ?? null,
  };
}
