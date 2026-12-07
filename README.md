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

Plain HTML canvas and vanilla JavaScript — no build step. Tuning constants are at the top of `game.js`.
