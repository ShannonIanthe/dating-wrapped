#!/usr/bin/env node
/**
 * Dating Wrapped: an MCP server that turns your Hinge data export into a year-in-review.
 *
 * Tools (3):
 *   load_dating_data   - open the export (.zip, folder or matches.json)
 *   get_stats          - everything worth laughing about, as totals
 *   make_wrapped_card  - a shareable poster you can save as a PNG
 *
 * Everything runs locally. Message text is counted on your machine and never returned to Claude.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { loadExport, type Activity } from "./load.js";
import { computeStats, yearsIn } from "./stats.js";
import { renderCard } from "./card.js";

const state: { activity: Activity | null; source: string } = { activity: null, source: "" };

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }], isError: true });

const expandHome = (p: string) => (/^~(?=$|[\\/])/.test(p) ? path.join(os.homedir(), p.slice(1)) : p);

function loaded(): Activity {
  if (!state.activity) throw new Error("Nothing loaded yet. Call load_dating_data with the path to the Hinge export first.");
  return state.activity;
}

const period = {
  year: z.number().int().min(2012).max(2100).optional().describe("Calendar year. Defaults to the latest year in the export"),
  all_time: z.boolean().default(false).describe("Use the whole export instead of one year"),
};
const stats = (year?: number, allTime?: boolean) => {
  const a = loaded();
  return computeStats(a, allTime ? "all" : (year ?? yearsIn(a).at(-1) ?? new Date().getFullYear()));
};

/** Best effort: the file path is returned either way. */
function openFile(file: string) {
  const cmd = process.platform === "win32" ? "explorer.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  spawn(cmd, [file], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

const server = new McpServer(
  { name: "dating-wrapped", version: "1.0.0" },
  {
    instructions: [
      "You turn the user's Hinge export into a funny, kind year-in-review: Spotify Wrapped for their love life.",
      "Flow: load_dating_data -> get_stats -> tell them the 3 or 4 funniest findings -> make_wrapped_card.",
      "Newer Hinge exports contain no matches, no 'who liked first' and no dates. Those stats come back null, which means unknown, not zero.",
      "When dates is null and the user hasn't said, ask how many dates and situationships they had before making the card, and pass the answer in `extras`.",
      "Never guess a number: quote only what the tools or the user gave you.",
      "The export only has messages the user sent, so never claim that somebody ghosted them or didn't reply.",
      "Roast the behaviour (swiping at 1am on a Tuesday), never their looks, their worth or the people they matched with.",
      "If the numbers look like a rough year, be warmer than you are funny.",
    ].join(" "),
  },
);

server.registerTool(
  "load_dating_data",
  {
    title: "Load Hinge export",
    description:
      "Opens a Hinge data export: the .zip, the unzipped folder, or matches.json. Handles both the newer CSV layout and the older JSON one. " +
      "Returns which years it covers and what the export can't tell you. Never returns message text.",
    inputSchema: { path: z.string().min(1).describe("Absolute path, e.g. C:\\Users\\me\\Downloads\\hinge-export.zip") },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ path: input }) => {
    try {
      const full = path.resolve(expandHome(input.trim().replace(/^"|"$/g, "")));
      const a = await loadExport(full);
      const years = yearsIn(a);
      if (!years.length) throw new Error("The export opened, but there's no activity in it.");
      state.activity = a;
      state.source = full;
      return ok({
        loaded: full,
        format: a.format === "csv" ? "newer CSV export" : "older JSON export",
        years,
        files_read: a.files,
        ...(a.missingFiles.length && { missing_files: a.missingFiles }),
        ...(a.skippedRows && { unreadable_rows_skipped: a.skippedRows }),
        not_in_this_export:
          a.format === "csv"
            ? ["matches and match rate", "who liked first", "dates (We Met)", "messages other people sent"]
            : ["messages other people sent", "roses"],
      });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "get_stats",
  {
    title: "Get dating stats",
    description:
      "Totals for one year or all time: likes, skips, conversations, prime swiping hour, longest silence, opener habits, emoji and month-by-month activity. " +
      "Fields that are null aren't in the export: say they're unknown, don't report them as zero.",
    inputSchema: period,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ year, all_time }) => {
    try {
      return ok(stats(year, all_time));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "make_wrapped_card",
  {
    title: "Make the Wrapped card",
    description:
      "Draws a 1080x1350 shareable poster with a Save as PNG button. You write the persona and the roast. The numbers are filled in from the export, " +
      "so don't pass any except `extras`, which is only for things the user told you themselves. The card labels extras as self-reported.",
    inputSchema: {
      persona: z.string().trim().min(3).max(40).describe("Title for their dating style, 2 to 4 words, e.g. 'The Midnight Optimist'"),
      roast: z.string().trim().min(3).max(150).describe("One affectionate, funny line based on a real stat. No names and no quoted messages"),
      extras: z
        .array(
          z.object({
            label: z.string().trim().min(1).max(24).describe("Singular or plural to match the value, e.g. 'situationship'"),
            value: z.number().int().min(0).max(99999),
          }),
        )
        .max(3)
        .default([])
        .describe("Numbers the user told you, e.g. dates and situationships. Never invent these"),
      ...period,
      output_dir: z.string().optional().describe("Where to save it. Defaults to the folder the export is in"),
      open: z.boolean().default(true).describe("Open the card in the browser"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ persona, roast, extras, year, all_time, output_dir, open }) => {
    try {
      const s = stats(year, all_time);
      const dir = output_dir ? path.resolve(expandHome(output_dir)) : path.dirname(state.source);
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, `dating-wrapped-${s.period.toLowerCase().replace(/\s+/g, "-")}.html`);
      await fs.writeFile(file, renderCard({ stats: s, persona, roast, extras }), "utf8");
      if (open) openFile(file);
      return ok({ card: file, opened: open, tip: "Click 'Save as PNG' under the card to get the image." });
    } catch (e) {
      return fail(e);
    }
  },
);

await server.connect(new StdioServerTransport());
