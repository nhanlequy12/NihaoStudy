$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$py = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    Write-Error "Chưa có môi trường Python tại $py. Chạy: py -3 -m venv server\.venv && server\.venv\Scripts\python.exe -m pip install -r server\requirements.txt"
}
Set-Location $root
$env:HF_HOME = Join-Path $PSScriptRoot "models_cache\hf"
$env:MODELSCOPE_CACHE = Join-Path $PSScriptRoot "models_cache\ms"
$env:PADDLE_PDX_CACHE_HOME = Join-Path $PSScriptRoot "models_cache\paddlex"
$env:PADDLEX_HOME = $env:PADDLE_PDX_CACHE_HOME
$env:PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK = "True"
$env:HF_HUB_DISABLE_SYMLINKS_WARNING = "1"
Write-Host "Nǐ hǎo + API phụ đề 3 dòng đang chạy tại http://localhost:8787"
Write-Host "  - Trang học video: http://localhost:8787/#/media"
Write-Host "  - Trang quản trị tải lên: http://localhost:8787/#/media/admin"
& $py -m uvicorn server.app:app --host 127.0.0.1 --port 8787
