# Dating Wrapped 💘

Spotify Wrapped, but for your love life. An MCP server that lets Claude Desktop read your Hinge data export, find the funny parts, and make you a shareable card.

![Sample card made with invented data](docs/sample-card.png)

*Everything on this card is made up.*

## Tools

| Tool | What it does |
|---|---|
| `load_dating_data(path)` | Opens the export: the `.zip`, the unzipped folder, or `matches.json` |
| `get_stats(year?, all_time?)` | Likes, skips, conversations, prime swiping hour, longest silence, opener habits, signature emoji, month-by-month activity |
| `make_wrapped_card(persona, roast, extras?)` | Draws an animated poster with a **Save as PNG** button (1080 x 1350) |

Claude writes the persona and the roast. The numbers are filled in by code, so Claude can't make them up. Anything you tell Claude yourself (dates, situationships) is labelled "self-reported" on the card.

## Get your Hinge data

In the app: photo icon > **Account Settings** > **Download My Data**. [Hinge says](https://help.hinge.co/hc/en-us/articles/360011235813-How-do-I-request-a-copy-of-my-personal-data) most exports are ready within 30 days, and you have **48 hours** to download it once it is. You don't need it to try this: there's fake data below.

### What Hinge does and doesn't give you

Hinge doesn't document the file. There are two known layouts, and this server reads both:

| | Newer export (CSV files, seen in 2026) | Older export (`matches.json`) |
|---|---|---|
| Likes, skips, messages you sent | ✅ | ✅ |
| Roses | ✅ | ❌ |
| Matches, who liked first | ❌ | ✅ |
| Dates ("We Met") | ❌ | ✅ |
| Messages other people sent | ❌ | ❌ |

Missing stats are reported as unknown, never as zero. With the newer export, Claude asks you how many dates you went on.

The CSV layout comes from [SwipeStats' public notes](https://github.com/Boe-Ventures/swipestats.io) and the JSON one from [hinge-data-ts-wrapper](https://github.com/ikcede/hinge-data-ts-wrapper). If your export looks different, open an issue with the **file and column names only**, never the contents.

## Setup on Windows (about 10 minutes)

You need **Node.js 20 or newer** (`node --version` in PowerShell). If that errors, install the LTS version from [nodejs.org](https://nodejs.org), then reopen PowerShell.

**1. Download and build**

```powershell
cd $HOME
git clone https://github.com/ShannonIanthe/dating-wrapped
cd dating-wrapped
npm install
```

**2. Make the fake demo data**

```powershell
npm run demo-data
```

This writes `C:\Users\YOU\dating-wrapped-demo\hinge-export.zip`: one invented year with 412 likes and a suspicious gap in June. It's the same every run.

**3. Get the two paths for the config**

```powershell
(Get-Command node).Source
(Resolve-Path dist\server.js).Path
```

**4. Edit the Claude Desktop config**

Quit Claude Desktop fully first (**File > Exit**, not the X), because it can overwrite your changes while it's running. Then:

```powershell
notepad "$env:APPDATA\Claude\claude_desktop_config.json"
```

Add `dating-wrapped` inside `mcpServers`, next to any servers already there. Use your paths from step 3, with every `\` doubled:

```json
{
  "mcpServers": {
    "dating-wrapped": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\Users\\YOU\\dating-wrapped\\dist\\server.js"]
    }
  }
}
```

Save, reopen Claude Desktop, and the three tools appear in the tools menu.

**macOS / Linux:** same steps. On macOS the config is at `~/Library/Application Support/Claude/claude_desktop_config.json`, and `which node` gives you the node path.

## Try it

> Do my Dating Wrapped: C:\Users\YOU\dating-wrapped-demo\hinge-export.zip. I went on 6 dates and had 1 situationship. Roast me gently, then make the card.

## Privacy

- The export is read on your computer. This server makes no network requests, and the card loads nothing from the internet.
- Only the likes, roses, skips, blocks and chat files are opened. Your profile (name, email, phone, birthday), photos and IP logs are not.
- **Claude does see your totals**, such as "412 likes" or "Sundays at 11pm". It never gets message text, like comments or conversation IDs.
- Hinge's export doesn't include other people's names or messages.
- `.gitignore` blocks exports and cards, so you can't commit your love life by accident.

## How the numbers work

- **Times** are converted from UTC to your computer's time zone.
- **Longest conversation** counts only your messages, because those are all Hinge gives you.
- **Longest silence** is the longest gap between days when you swiped or sent a message.
- **Skips** in the older export are removals with no match. The newer one lists them separately.

## Development

```powershell
npm test   # builds, then runs both formats, messy files and error cases through the real server
```

`src/load.ts` (finding and parsing the export), `src/stats.ts` (the numbers), `src/card.ts` (the poster), `src/server.ts` (the three tools), `src/make-demo-data.ts` (fake data).

Not affiliated with Hinge. Fonts: [Bowlby One](https://fontsource.org/fonts/bowlby-one) and [DM Sans](https://fontsource.org/fonts/dm-sans), both under the SIL Open Font License.

## License

MIT
