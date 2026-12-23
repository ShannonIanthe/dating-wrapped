#!/usr/bin/env node
/**
 * Writes a completely made-up year of dating in both Hinge layouts:
 *   hinge-export.zip        the newer CSV tables
 *   old-format/matches.json the older JSON file
 * Same numbers on every run, so your demo doesn't change between takes.
 *
 * The plot: keen January, a situationship that swallows late May to mid July, a dramatic August comeback.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";

const argOut = process.argv.indexOf("--out");
const out = path.resolve(argOut > 0 ? process.argv[argOut + 1] : path.join(os.homedir(), "dating-wrapped-demo"));
const YEAR = 2026;

// Small seeded random generator (mulberry32).
let seed = 214;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = <T>(xs: T[]) => xs[int(0, xs.length - 1)];

//            Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec  -> 412 likes
const LIKES = [58, 47, 31, 28, 14, 0, 9, 96, 44, 33, 29, 23];
const SKIPS_PER_LIKE = 4.6;
const CHATS = [7, 6, 4, 4, 2, 0, 1, 11, 5, 3, 3, 2]; // 48
const LAST_DAY = [31, 28, 31, 30, 27, 0, 31, 31, 30, 31, 30, 20];
const FIRST_DAY = [1, 1, 1, 1, 1, 0, 16, 1, 1, 1, 1, 1];

/** A moment in your local time zone. Sundays at 11pm do a lot of heavy lifting. */
function moment(month: number): Date {
  const lo = FIRST_DAY[month], hi = LAST_DAY[month];
  let day = int(lo, hi);
  let hour = pick([8, 12, 13, 18, 19, 20, 21, 21, 22, 22, 23, 23, 0, 1]);
  if (rand() < 0.22) {
    const sundays = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((d) => new Date(YEAR, month, d).getDay() === 0);
    day = pick(sundays);
    hour = 23;
  }
  return new Date(YEAR, month, day, hour, int(0, 59), int(0, 59));
}

const OPENERS = [
  "Hey! How's your week going?", "Hey 😂 ok your dog is the main character", "Heyyy", "Hi! Important question: best tacos in town?",
  "Hey, is that Lisbon??", "Ok but pineapple on pizza, defend yourself", "Two truths and a lie, go", "Hey! Fellow terrible bowler here 😂",
];
const LINES = [
  "Hahaha stop", "That's actually so funny 😂", "Wait, tell me more", "Okay I respect that", "Lol same", "I'm free Thursday?", "Not the spreadsheet 😂",
  "Honestly, fair", "I have so many questions", "My cat disagrees", "Haha okay you win", "That place is so good", "Tell me you own a proper coffee machine", "👀",
];

const likes: { at: Date; comment: string }[] = [];
const skips: Date[] = [];
LIKES.forEach((n, m) => {
  for (let i = 0; i < n; i++) likes.push({ at: moment(m), comment: rand() < 0.31 ? pick(OPENERS) : "" });
  for (let i = 0; i < Math.round(n * SKIPS_PER_LIKE); i++) skips.push(moment(m));
});

const chats: { id: string; sent: { at: Date; text: string }[] }[] = [];
const quietAfter = new Date(YEAR, 4, 27, 23, 59).getTime();
const backAgain = new Date(YEAR, 6, 16).getTime();
const theEnd = new Date(YEAR, 11, 20, 23, 59).getTime();
CHATS.forEach((n, m) => {
  for (let i = 0; i < n; i++) {
    let at = moment(m).getTime();
    const theOne = m === 3 && i === 0; // you know the one
    const length = theOne ? 86 : rand() < 0.3 ? 1 : int(3, 22);
    const sent = [];
    for (let k = 0; k < length; k++) {
      if (at > theEnd || (at > quietAfter && at < backAgain)) break;
      sent.push({ at: new Date(at), text: k ? pick(LINES) : pick(OPENERS) });
      at += int(4, theOne ? 700 : 900) * 60_000;
    }
    chats.push({ id: `demo-${m + 1}-${i + 1}`, sent });
  }
});
const roses = [new Date(YEAR, 1, 14, 21, 14), new Date(YEAR, 7, 2, 23, 40), new Date(YEAR, 7, 9, 23, 5)];
const blocks = Array.from({ length: 19 }, () => moment(pick([0, 1, 2, 3, 7, 8, 9])));

// ---------------------------------------------------------------- newer CSV layout

const csv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(",")).join("\r\n") + "\r\n";
const events = (rows: { at: Date; comment?: string }[]) => csv([["timestamp", "comment"], ...rows.map((r) => [r.at.toISOString(), r.comment ?? ""])]);
const tables: Record<string, string> = {
  match_likes: events(likes),
  match_skips: events(skips.map((at) => ({ at }))),
  match_roses: events(roses.map((at) => ({ at }))),
  match_blocks: events(blocks.map((at) => ({ at }))),
  chat_message: csv([["timestamp", "match_id", "action", "message"], ...chats.flatMap((c) => c.sent.map((s) => [s.at.toISOString(), c.id, "sent", s.text]))]),
};
mkdirSync(path.join(out, "old-format"), { recursive: true });
const zipPath = path.join(out, "hinge-export.zip");
writeFileSync(zipPath, zipSync(Object.fromEntries(Object.entries(tables).map(([name, body]) => [`export/${name}/${name}.csv`, strToU8(body)]))));

// ---------------------------------------------------------------- older JSON layout

const iso = (d: Date) => d.toISOString().slice(0, 19);
// 30 of the chats started with your like, 18 with theirs. Six turned into dates.
const matched = new Set<(typeof likes)[number]>();
const matchedLike = chats.map((c, i) => {
  if (i % 8 >= 5) return null;
  const like = likes.filter((l) => !matched.has(l) && l.at < c.sent[0].at).sort((a, b) => +b.at - +a.at)[0] ?? null;
  if (like) matched.add(like);
  return like;
});
const people: Record<string, unknown[]>[] = [
  ...skips.map((at) => ({ block: [{ block_type: "remove", timestamp: iso(at), type: "block" }] })),
  ...likes.filter((l) => !matched.has(l)).map((l) => ({ like: [{ timestamp: iso(l.at), type: "like", ...(l.comment && { comment: l.comment }) }] })),
];
chats.forEach((c, i) => {
  const at = c.sent[0].at;
  const like = matchedLike[i];
  people.push({
    ...(like && { like: [{ timestamp: iso(like.at), type: "like", ...(like.comment && { comment: like.comment }) }] }),
    match: [{ timestamp: iso(at), type: "match" }],
    chats: c.sent.map((s) => ({ body: s.text, timestamp: iso(s.at), type: "chats" })),
    ...(i % 8 === 3 && { we_met: [{ timestamp: iso(new Date(at.getTime() + 6 * 86_400_000)), did_meet_subject: "Yes", type: "we_met" }] }),
  });
});
const jsonPath = path.join(out, "old-format", "matches.json");
writeFileSync(jsonPath, JSON.stringify(people, null, 1));

console.log(`Made up a year of dating:\n  ${zipPath}   (newer CSV export, use this one)\n  ${jsonPath}   (older JSON export)`);
