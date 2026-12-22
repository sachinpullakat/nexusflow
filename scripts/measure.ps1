# Run from the repository root with an isolated DATABASE_URL and no other NexusFlow processes.
$ErrorActionPreference = "Stop"
$timer = [Diagnostics.Stopwatch]::StartNew()
$client = Start-Process node -ArgumentList 'benchmarks/run.mjs' -PassThru -WindowStyle Hidden -RedirectStandardOutput benchmarks/current.txt
$rows = while (!$client.HasExited) {
  foreach ($p in (Get-Process -Name coordinator,worker -ErrorAction SilentlyContinue)) {
    if ($p.Path -and (Split-Path $p.Path) -eq (Resolve-Path .tools).Path) {
      [pscustomobject]@{ms=$timer.ElapsedMilliseconds;name=$p.ProcessName;pid=$p.Id;cpu_seconds=$p.CPU;working_bytes=$p.WorkingSet64}
    }
  }
  Start-Sleep -Milliseconds 200
}
$rows | Export-Csv -NoTypeInformation benchmarks/resources.csv
if ($client.ExitCode) {throw "Benchmark exited $($client.ExitCode)"}
Get-Content benchmarks/current.txt
