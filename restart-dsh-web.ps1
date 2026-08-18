# dsh-askbetter: 重启 dsh web 以加载最新插件代码（host 端代码变更需重启生效）
# 用法: powershell -ExecutionPolicy Bypass -File C:\Users\zhengby\dsh-askbetter\restart-dsh-web.ps1
$ErrorActionPreference = "SilentlyContinue"

$listener = Get-NetTCPConnection -LocalPort 3080 -State Listen | Select-Object -First 1 -ExpandProperty OwningProcess
if ($listener) {
    Write-Host "Stopping old dsh web (PID $listener)..."
    Stop-Process -Id $listener -Force
    Start-Sleep -Seconds 3
}

Write-Host "Starting new dsh web..."
Start-Process -FilePath "C:\Program Files\nodejs\node.exe" `
    -ArgumentList "C:\Users\zhengby\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\lib\bin.js","web" `
    -WindowStyle Hidden -WorkingDirectory "C:\Users\zhengby"

Start-Sleep -Seconds 8
try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:3080/" -UseBasicParsing -TimeoutSec 8
    Write-Host "dsh web restarted (status $($r.StatusCode)). Refresh browser and try /askbetter."
} catch {
    Write-Host "dsh web starting... wait a few seconds then refresh browser."
}
