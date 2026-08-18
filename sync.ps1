# dsh-askbetter 同步脚本：把源码同步到 web profile 的 node_modules 安装副本。
# 用法：powershell -File sync.ps1
# 之后需要重启 dsh web 生效。
$src = "C:\Users\zhengby\dsh-askbetter"
$dst = "C:\Users\zhengby\.dsh\profiles\web\node_modules\dsh-askbetter"

if (-not (Test-Path $dst)) {
    New-Item -ItemType Directory -Path $dst -Force | Out-Null
}

robocopy "$src\lib" "$dst\lib" /E /NFL /NDL /NJH /NJS | Out-Null
Copy-Item "$src\package.json", "$src\dsh.plugin.json", "$src\cordis.patch.yml", "$src\README.md" $dst -Force

Write-Host "已同步 dsh-askbetter 到 profile node_modules。请重启 dsh web 生效。"
