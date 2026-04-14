# Claude Usage Extension

An Antigravity (VS Code) status bar extension that displays your Claude Pro usage percentages in real time.

## What it shows

`☁ 5h:42% (resets in 1h 12m) · 7d:18%`

- **5h** — usage in the current 5-hour window, with time until reset
- **7d** — usage in the current 7-day window
- **+N%** — extra usage (if enabled on your account)

Color coding: yellow at 80%+, red at 100%.

## Installation

### Automatic (via dotfiles setup.sh)
The setup script installs this automatically. Just run:
```bash
bash ~/Documents/Claude/dotfiles/setup.sh
```

### Manual
Copy the extension folder into your Antigravity extensions directory:
```bash
cp -r claude-usage-extension ~/.antigravity/extensions/claude-usage-link
```
Then restart Antigravity.

## First-time setup

1. Open Antigravity and run the command: **Claude: Set Cookies**
2. Open claude.ai in Chrome → DevTools (`F12`) → Application → Cookies → `claude.ai`
3. Copy the value of `sessionKey` and paste it into the prompt
4. Optionally paste `cf_clearance` too (fixes 403 errors)

Your session key is stored in VS Code's encrypted secrets store — never in plain text.

## Refreshing

Usage updates automatically every 5 minutes. To force a refresh, run the command: **Claude: Refresh Usage**
