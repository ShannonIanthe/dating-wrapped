/**
 * Reads a Hinge data export and turns it into plain activity events.
 *
 * Hinge has shipped two layouts, and neither is officially documented:
 *   - CSV tables (seen in 2026 exports): match_likes.csv, chat_message.csv, ...
 *     There is NO match, "who liked first" or "we met" data in this one.
 *   - matches.json (older exports): one entry per person, including matches and "We met".
 *
 * Privacy: only the activity files listed below are opened. user.csv / user.json (name,
 * email, phone, birthday), photos and IP logs are never read.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";

export interface Message { at: number; conversation: string; text: string }
export interface Match { at: number; youLikedFirst: boolean }

export interface Activity {
  format: "csv" | "json";
  likes: { at: number; withComment: boolean }[];
  skips: number[];
  /** CSV: every block/removal Hinge recorded. JSON: matches you removed or blocked. */
  removals: number[];
  messages: Message[];
  /** null = this export doesn't contain the data. That is different from zero. */
  roses: number[] | null;
  matches: Match[] | null;
  likesThatMatched: number[] | null; // timestamps of the likes that became a match
  dates: number[] | null; // "We met: Yes"
  files: string[];
  missingFiles: string[];
  skippedRows: number;
}

const CSV_FILES = ["match_likes.csv", "match_roses.csv", "match_skips.csv", "match_blocks.csv", "chat_message.csv"] as const;
const WANTED = new Set<string>([...CSV_FILES, "matches.json"]);

const MAX_ZIP_BYTES = 500 * 1024 * 1024;
const MAX_TEXT_BYTES = 100 * 1024 * 1024;
const MAX_FOLDER_ENTRIES = 5000;

const HELP = "Point me at the .zip Hinge gave you, the unzipped folder, or matches.json.";

// ---------------------------------------------------------------- finding the files

const wantedName = (p: string): string | null => {
  const parts = p.split(/[\\/]/);
  const base = parts[parts.length - 1].toLowerCase();
  return !parts.includes("__MACOSX") && WANTED.has(base) ? base : null;
};

class Found {
  readonly texts = new Map<string, string>();
  add(name: string, text: string) {
    // Two copies means two exports. Adding them together would double-count your love life.
    if (this.texts.has(name)) throw new Error(`Found more than one ${name}. Point me at a single export (the .zip itself is easiest).`);
    this.texts.set(name, text);
  }
}

function readZip(bytes: Uint8Array, found: Found) {
  let entries;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => {
        if (!wantedName(f.name)) return false; // photos etc. are never decompressed
        if (f.originalSize > MAX_TEXT_BYTES) throw new Error("too-big");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof Error && e.message === "too-big") throw new Error("A file inside that zip is over 100 MB, which doesn't look like a Hinge export.");
    throw new Error("That zip couldn't be opened. It may be a partial download, so try downloading it from Hinge again.");
  }
  for (const [name, data] of Object.entries(entries)) found.add(wantedName(name)!, strFromU8(data));
}

async function readTextFile(file: string, found: Found) {
  const { size } = await fs.stat(file);
  if (size > MAX_TEXT_BYTES) throw new Error(`${path.basename(file)} is over 100 MB, which doesn't look like a Hinge export.`);
  found.add(wantedName(file)!, await fs.readFile(file, "utf8"));
}

async function readFolder(root: string, found: Found) {
  let seen = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (++seen > MAX_FOLDER_ENTRIES) throw new Error(`That folder has too many files in it. ${HELP}`);
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4 && e.name !== "node_modules" && !e.name.startsWith(".")) await walk(full, depth + 1);
      else if (e.isFile() && wantedName(full)) await readTextFile(full, found);
    }
  };
  await walk(root, 0);
}

export async function loadExport(target: string): Promise<Activity> {
  let stat;
  try {
    stat = await fs.stat(target);
  } catch {
    throw new Error(`Nothing found at ${target}. ${HELP}`);
  }
  const found = new Found();
  if (stat.isDirectory()) await readFolder(target, found);
  else if (/\.zip$/i.test(target)) {
    if (stat.size > MAX_ZIP_BYTES) throw new Error("That zip is over 500 MB. Unzip it and point me at the folder instead.");
    readZip(await fs.readFile(target), found);
  } else if (wantedName(target)) await readTextFile(target, found);
  else throw new Error(`${path.basename(target)} isn't something I can read. ${HELP}`);

  const json = found.texts.get("matches.json");
  const hasCsv = CSV_FILES.some((f) => found.texts.has(f));
  if (json !== undefined && hasCsv) throw new Error("Found both an old (JSON) and a new (CSV) export there. Point me at just one so nothing is counted twice.");
  if (json !== undefined) return fromJson(json);
  if (hasCsv) return fromCsv(found.texts);
  throw new Error(`No Hinge activity files found at ${target}. ${HELP}`);
}

// ---------------------------------------------------------------- parsing

/** Times without an offset are treated as UTC. Returns null when it isn't a plausible date. */
export function parseTime(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?\s*(Z|UTC|[+-]\d{2}:?\d{2})?$/i);
  if (!m) return null;
  const offset = !m[4] || /^(z|utc)$/i.test(m[4]) ? "Z" : m[4].replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  const t = Date.parse(`${m[1]}T${m[2]}${(m[3] ?? "").slice(0, 4)}${offset}`);
  return Number.isNaN(t) ? null : t;
}

/** Small RFC 4180 reader: quoted commas, newlines inside quotes, doubled quotes, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}

function fromCsv(texts: Map<string, string>): Activity {
  let skippedRows = 0;
  const table = (file: string, required: string[]) => {
    const text = texts.get(file);
    if (text === undefined) return [];
    const [head = [], ...body] = parseCsv(text);
    const headers = head.map((h) => h.trim().toLowerCase());
    const absent = required.filter((r) => !headers.includes(r));
    if (absent.length) throw new Error(`${file} doesn't have the column(s) I expected: ${absent.join(", ")}. Hinge may have changed its export format.`);
    const out: { at: number; row: Record<string, string> }[] = [];
    for (const cells of body) {
      const row = Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""]));
      const at = parseTime(row.timestamp);
      if (at === null || cells.length !== headers.length) skippedRows++;
      else out.push({ at, row });
    }
    return out;
  };
  const times = (file: string) => table(file, ["timestamp"]).map((r) => r.at);

  return {
    format: "csv",
    likes: table("match_likes.csv", ["timestamp"]).map((r) => ({ at: r.at, withComment: !!r.row.comment?.trim() })),
    roses: texts.has("match_roses.csv") ? times("match_roses.csv") : null,
    skips: times("match_skips.csv"),
    removals: times("match_blocks.csv"),
    messages: table("chat_message.csv", ["timestamp", "match_id", "message", "action"])
      .filter((r) => r.row.action.trim().toLowerCase() === "sent" && r.row.match_id)
      .map((r) => ({ at: r.at, conversation: r.row.match_id, text: r.row.message })),
    matches: null,
    likesThatMatched: null,
    dates: null,
    files: [...texts.keys()],
    missingFiles: CSV_FILES.filter((f) => !texts.has(f)),
    skippedRows,
  };
}

function fromJson(text: string): Activity {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("matches.json isn't valid JSON. It may be a partial download.");
  }
  if (!Array.isArray(data)) throw new Error("matches.json doesn't look like a Hinge export (expected a list).");

  const a: Activity = {
    format: "json", likes: [], roses: null, skips: [], removals: [], messages: [],
    matches: [], likesThatMatched: [], dates: [], files: ["matches.json"], missingFiles: [], skippedRows: 0,
  };
  type Row = Record<string, unknown>;
  data.forEach((entry: Row, i) => {
    const list = (key: string) => {
      const v = entry?.[key];
      const rows: { at: number; row: Row }[] = [];
      for (const row of Array.isArray(v) ? (v as Row[]) : []) {
        const at = parseTime(row?.timestamp);
        if (at === null) a.skippedRows++;
        else rows.push({ at, row });
      }
      return rows;
    };
    const like = list("like")[0];
    const match = list("match")[0];
    const block = list("block")[0];
    if (like) a.likes.push({ at: like.at, withComment: typeof like.row.comment === "string" && !!like.row.comment.trim() });
    if (match) a.matches!.push({ at: match.at, youLikedFirst: !!like });
    if (match && like) a.likesThatMatched!.push(like.at);
    // Hinge logs both "X" on a profile and "unmatch" as a block. Only a match tells them apart.
    if (block) (match ? a.removals : a.skips).push(block.at);
    for (const c of list("chats")) a.messages.push({ at: c.at, conversation: String(i), text: typeof c.row.body === "string" ? c.row.body : "" });
    const met = list("we_met").find((w) => w.row.did_meet_subject === "Yes");
    if (met) a.dates!.push(met.at);
  });
  return a;
}
