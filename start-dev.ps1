param (
    [switch]$NoTunnel,
    [switch]$Docker
)

Write-Host ""
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "   🏏 BIDXI (IPL MOCK AUCTION) — MULTI-SERVICE DEV RUNNER" -ForegroundColor Yellow
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host ""

$dockerInstalled = Get-Command docker -ErrorAction SilentlyContinue

if ($Docker) {
    if (-not $dockerInstalled) {
        Write-Host "[WARNING] Docker is not detected in your PATH. Falling back to native runner..." -ForegroundColor Red
        if ($NoTunnel) {
            pnpm dev
        } else {
            pnpm start
        }
    } else {
        if ($NoTunnel) {
            Write-Host "[DOCKER] Starting Backend & Frontend containers..." -ForegroundColor Green
            docker compose up
        } else {
            Write-Host "[DOCKER] Starting Backend, Frontend, and Cloudflare Tunnel containers..." -ForegroundColor Green
            docker compose --profile tunnel up
        }
    }
} else {
    if ($NoTunnel) {
        Write-Host "[LOCAL] Starting Backend (Port 8787) & Frontend (Port 5173)..." -ForegroundColor Green
        pnpm dev
    } else {
        Write-Host "[LOCAL + TUNNEL] Starting Backend, Frontend, and Cloudflare Tunnel..." -ForegroundColor Green
        pnpm start
    }
}
