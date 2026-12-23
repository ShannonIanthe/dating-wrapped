// Talks to the real server over stdio, the way Claude Desktop does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { unzipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(path.join(os.tmpdir(), "dating-wrapped-"));
execFileSync(process.execPath, [path.join(root, "dist", "make-demo-data.js"), "--out", tmp]);
const zip = path.join(tmp, "hinge-export.zip");
const json = path.join(tmp, "old-format", "matches.json");

async function withServer(run) {
  const client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "server.js")], env: { ...process.env }, stderr: "ignore" }));
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content[0].text;
    return { error: !!r.isError, text, json: r.isError ? null : JSON.parse(text) };
  };
  try {
    await run(call, client);
  } finally {
    await client.close();
  }
}

test("newer CSV export: load, stats, card", () =>
  withServer(async (call, client) => {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ["get_stats", "load_dating_data", "make_wrapped_card"]);
    assert.match((await call("get_stats")).text, /Nothing loaded yet/);

    const loaded = await call("load_dating_data", { path: `"${zip}"` });
    assert.equal(loaded.json.format, "newer CSV export");
    assert.deepEqual(loaded.json.years, [2026]);

    const stats = await call("get_stats");
    const s = stats.json;
    assert.equal(s.likes_sent, 412);
    assert.equal(s.conversations, 48);
    assert.equal(s.longest_conversation, 86);
    assert.equal(s.prime_time.label, "Sundays at 11pm");
    assert.equal(s.longest_silence.days, 49);
    assert.equal(s.by_month.find((m) => m.month === "2026-06").likes, 0, "quiet months stay on the chart");
    assert.equal(s.matches, null, "unknown is not zero");
    assert.equal(s.dates, null);
    for (const secret of ["spreadsheet", "Lisbon", "demo-4-1"]) assert.ok(!(loaded.text + stats.text).includes(secret), `leaked: ${secret}`);

    const card = (await call("make_wrapped_card", {
      persona: "The </script> Optimist", roast: "A test roast", open: false,
      extras: [{ label: "dates", value: 6 }, { label: "situationship", value: 1 }],
    })).json;
    const html = readFileSync(card.card, "utf8");
    assert.equal(path.dirname(card.card), tmp);
    assert.ok(html.includes('"value":412') && html.includes("Self-reported: dates, situationship"));
    assert.equal(html.match(/<\/script>/g).length, 1, "text can't break out of the script tag");
    assert.ok(!/(?:src|href)="?https?:|url\(http/.test(html), "the card loads nothing from the internet");
  }));

test("older JSON export has matches and dates, and agrees on the rest", () =>
  withServer(async (call) => {
    assert.equal((await call("load_dating_data", { path: json })).json.format, "older JSON export");
    const s = (await call("get_stats", { all_time: true })).json;
    assert.deepEqual([s.likes_sent, s.skips, s.conversations, s.matches, s.dates], [412, 1895, 48, 48, 6]);
    assert.equal(s.roses_sent, null);
  }));

test("an unzipped folder with missing and messy files", () =>
  withServer(async (call) => {
    const dir = path.join(tmp, "unzipped");
    mkdirSync(dir);
    const files = unzipSync(readFileSync(zip));
    writeFileSync(path.join(dir, "match_likes.csv"), files["export/match_likes/match_likes.csv"]);
    // Extra column, different column order, a message with a comma, quote and newline, a received row and a broken date.
    writeFileSync(
      path.join(dir, "chat_message.csv"),
      '\uFEFFmatch_id,extra,message,action,timestamp\na,1,"Hey, ""you""\nhaha",sent,2026-03-01 12:00:00.123456\na,1,hi,received,2026-03-01T12:01:00Z\nb,1,yo,sent,not-a-date\n',
    );
    const loaded = (await call("load_dating_data", { path: dir })).json;
    assert.equal(loaded.unreadable_rows_skipped, 1);
    assert.ok(loaded.missing_files.includes("match_skips.csv"));
    const s = (await call("get_stats")).json;
    assert.equal(s.messages_sent, 1, "only messages you sent");
    assert.equal(s.haha_count, 1);
    assert.equal(s.skips, null, "a missing file is unknown, not zero");
    assert.equal(s.likes_per_100_profiles, null);
  }));

test("clear errors", () =>
  withServer(async (call) => {
    const load = async (p) => (await call("load_dating_data", { path: p })).text;
    assert.match(await load(path.join(tmp, "nope.zip")), /Nothing found/);
    assert.match(await load(tmp), /old \(JSON\) and a new|more than one/); // both demo exports, plus the folder above
    const bad = path.join(tmp, "bad.zip");
    writeFileSync(bad, "not a zip");
    assert.match(await load(bad), /couldn't be opened/);
    await call("load_dating_data", { path: zip });
    assert.match((await call("get_stats", { year: 2019 })).text, /Years with data: 2026/);
  }));
