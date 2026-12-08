# Panel Spin

A minimal vector-style browser game. A panel spins in a starfield; rocks drift in from the right. Don't let the panel touch them.

## Play

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8123
```

## Controls

| Input | Action |
|---|---|
| Arrow keys / WASD, or drag | Move the panel |
| Hold Space | Spin faster (uses the spin meter) |
| Hold or tap Shift | Stop the spin (uses the spin meter) |
| Space / Enter / tap | Start or restart |

The spin meter drains while boosting or stopping and recharges otherwise. If it runs dry it locks until it refills past the tick mark. Rocks come faster and more often the longer you survive.

## High scores

Scoring a top-10 result asks for three initials in a text box (on phones, tap the box to bring up the keyboard). Enter or Save stores them; your last initials are filled in for next time.

Scores are shared through a Google Sheet. The game talks to a small Google Apps Script web app attached to the sheet ([`apps-script/Code.gs`](apps-script/Code.gs)). Until that's set up, or if it can't be reached, scores are kept in the player's own browser.

To connect a sheet:

1. Open the Google Sheet (first tab, header row `Initials | Score | Date`).
2. **Extensions → Apps Script**, replace the contents of `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs), and save.
3. **Deploy → New deployment**, type **Web app**, *Execute as* **Me**, *Who has access* **Anyone**. Authorise when asked.
4. Copy the web app URL (ends in `/exec`) into `SCORES_URL` at the top of `game.js`, then commit and push.

Anyone who can play can submit a score, so the sheet is open to made-up entries; the script only accepts 3-letter initials and whole-number scores. Delete bad rows straight from the sheet.

Plain HTML canvas and vanilla JavaScript — no build step. Tuning constants are at the top of `game.js`.
