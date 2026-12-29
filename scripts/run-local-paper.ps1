# ALV3 local paper-mode launcher (Windows)
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

Write-Host "ALV3 local setup - paper/research only" -ForegroundColor Cyan

$node = (& node --version).Trim()
if ($LASTEXITCODE -ne 0) {
  throw "Node.js is not installed or is not on PATH. Install Node.js 22 LTS, reopen PowerShell, and run this script again."
}
$major = [int](($node -replace '^v','').Split('.')[0])
if ($major -lt 20) {
  throw "Detected Node.js $node. Install Node.js 22 LTS (20+ minimum), then retry."
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "npm was not found. Reinstall Node.js 22 LTS with npm enabled."
}

# Keep the internal paper ledger in this repository's local data folder.
$env:ALV3_DATA_DIR = Join-Path $RepoRoot "data"
New-Item -ItemType Directory -Force -Path $env:ALV3_DATA_DIR | Out-Null

Write-Host "Installing dependencies..." -ForegroundColor Cyan
npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }

Write-Host "Running TypeScript checks..." -ForegroundColor Cyan
npm run lint
if ($LASTEXITCODE -ne 0) { throw "TypeScript checks failed. The app has not been started." }

Write-Host "Running Grok paper-engine tests..." -ForegroundColor Cyan
npm test
if ($LASTEXITCODE -ne 0) { throw "Tests failed. The app has not been started." }

Write-Host "Building the application..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Build failed. The app has not been started." }

Write-Host "Starting ALV3. Open http://localhost:3000 in your browser." -ForegroundColor Green
Write-Host "The Grok engine remains stopped until you explicitly start it in the app." -ForegroundColor Yellow
Write-Host "Paper ledger folder: $env:ALV3_DATA_DIR"
npm start
