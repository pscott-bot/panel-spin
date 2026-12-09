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
| ← / → on the title or game-over screen | Choose Easy, Medium or Hard |
| Space / Enter / tap, or tap a level | Start or restart |

The spin meter drains while boosting or stopping, and only refills as rocks leave the screen on the left: each one adds a tenth. If it runs dry it locks until it refills past the tick mark. Rocks come faster and more often the longer you survive. Easy, Medium and Hard change how fast they move, how often they come, how quickly the game ramps up, and the panel length (Easy 70%, Medium and Hard 85%). On Hard, rocks that collide bounce off each other, bigger ones pushing smaller ones harder; a rock knocked off the top or bottom still scores, one knocked back out on the right doesn't.

### Pick-ups

| Colour | Effect |
|---|---|
| Green diamond | Shrinks the panel or slows its spin for 10 seconds. Greens stack: each extra shrink or slow goes further (shrink 60% → 45% → 34% → 25% floor; slow 40% → 24% → 14% → 10% floor) and restarts the 10 seconds. Greens are commonest on Easy (13% of objects), then Medium (8%), then Hard (4%). |
| Green octagon | A 10-second shield: rocks that hit the panel shatter rather than ending the game, scoring 5 for a small rock and 3 for a medium or large one. Each extra shield adds 10 seconds (up to 30). Shields are 3% of objects on Easy, 2% on Medium, 1.2% on Hard. |
| Green star | A bomb: every rock on screen blows up at once, +1 each. Bombs are 2% of objects on Easy, 1.2% on Medium, 0.8% on Hard. |
| Purple | For 10 seconds, one of: makes the panel 25% longer, speeds up every rock by 1.5× ("FAST ROCKS"), or reverses the panel's spin ("REVERSE SPIN"). A third each. |

Active effects and their seconds remaining show bottom-right.

## High scores

Each difficulty has its own top 10; the title screen shows all three side by side, and the game-over screen shows the one for the level you played. Scoring a top-10 result asks for three initials in a text box (on phones, tap the box to bring up the keyboard). Enter or Save stores them, Skip or Esc leaves the table alone; your last initials are filled in for next time. If the sheet's script is an older version with one shared list, only Medium uses the sheet and Easy / Hard keep their top 10 on the device until the script is updated.

Scores are shared through a Google Sheet. The game talks to a small Google Apps Script web app attached to the sheet ([`apps-script/Code.gs`](apps-script/Code.gs)). Until that's set up, or if it can't be reached, scores are kept in the player's own browser.

To connect a sheet:

1. Open the Google Sheet (first tab, header row `Initials | Score | Date | Difficulty`; rows with no difficulty count as Medium).
2. **Extensions → Apps Script**, replace the contents of `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs), and save.
3. **Deploy → New deployment**, type **Web app**, *Execute as* **Me**, *Who has access* **Anyone**. Authorise when asked.
4. Copy the web app URL (ends in `/exec`) into `SCORES_URL` at the top of `game.js`, then commit and push.

After changing the script later, use **Deploy → Manage deployments → Edit → Version: New version** so the URL stays the same.

Anyone who can play can submit a score, so the sheet is open to made-up entries; the script only accepts 3-letter initials and whole-number scores. Delete bad rows straight from the sheet.

Plain HTML canvas and vanilla JavaScript — no build step. Tuning constants are at the top of `game.js`.
