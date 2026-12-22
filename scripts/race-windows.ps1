# Use a private MinGW GCC toolchain. Only temporary race test binaries get fixed image addresses.
$ErrorActionPreference = "Stop"
$env:CGO_ENABLED = "1"
$gcc = (Get-Command gcc.exe).Source
$env:CC = "gcc"
$spec = Join-Path $env:TEMP ("nf-" + [guid]::NewGuid() + ".specs")
try {
  if ($gcc.Contains(" ")) {
    $fs = New-Object -ComObject Scripting.FileSystemObject
    (gcc -dumpspecs).Replace('%:if-exists(default-manifest.o%s)','default-manifest.o%s') | Set-Content -Encoding ascii $spec
    $env:CGO_LDFLAGS = "-specs=" + $fs.GetFile($spec).ShortPath
  }
  go test -race "-ldflags=-extldflags=-Wl,--disable-dynamicbase,--image-base,0x140000000" -count=1 -cover ./cmd/... ./internal/... ./pkg/...
  if ($LASTEXITCODE) { throw "Race tests failed" }
} finally {
  if (Test-Path -LiteralPath $spec) { Remove-Item -LiteralPath $spec }
}
