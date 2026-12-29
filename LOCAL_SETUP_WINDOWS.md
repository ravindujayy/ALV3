# Run ALV3 locally on Windows (free)

This runs the existing ALV3 application on your Windows PC. It does not deploy to Render, connect to an exchange for order placement, or enable live trading.

## Requirements

- Windows 10 or 11
- Git for Windows
- Node.js 22 LTS (includes npm)

## First-time setup

1. Open PowerShell.
2. Run:

```powershell
git clone -b feature/grok-atr-ema200-primary https://github.com/ravindujayy/ALV3.git
cd ALV3
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\run-local-paper.ps1
```

The launcher installs dependencies, runs TypeScript checks, runs the Grok tests, builds the app, and starts the server. It stops if any check fails.

## Open the app

- App: http://localhost:3000
- Health: http://localhost:3000/api/health
- Grok status: http://localhost:3000/api/grok/status

The Grok engine is not auto-started. Start it manually from the Grok section only after checking its paper settings.

## Paper-only safety

- The Grok ledger is an internal local simulation stored in the repository's `data` folder.
- This is separate from the Alpaca paper account.
- No Alpaca orders are submitted by this local Grok scheduler.
- Do not add live exchange credentials or enable live trading.
- Keep the PC awake and connected while testing; closing the PowerShell window stops the server.

## Restarting later

Open PowerShell, enter the repository folder, and run:

```powershell
.\scripts\run-local-paper.ps1
```

To stop the server, press Ctrl+C in the PowerShell window.
