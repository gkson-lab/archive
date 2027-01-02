# one sitting: the app stays open while the screen goes from puzzle to puzzle, to a blank page, to a game. every board must be found again
$show = Start-Process powershell -PassThru -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$PWD\Windows\test\slides.ps1", "$PWD"
$app = Start-Process .\puzzlesolvi.exe -PassThru -ArgumentList '--log', "$PWD\log.txt", 1
Start-Sleep 48; if (-not $show.HasExited) { $show.Kill() }; $app.Kill()
$want = Get-Content sit\want.txt; $shown = @(Get-Content shown.txt | ForEach-Object { [long]($_ -split ' ')[0] }); $log = Get-Content log.txt; $bad = 0
for ($i = 0; $i -lt $want.Count; $i++) {
  if ($want[$i] -eq '-') { continue }
  $end = if ($i + 1 -lt $shown.Count) { $shown[$i + 1] } else { [long]::MaxValue }
  $hit = $log | Where-Object { $p = $_ -split ' '; [long]$p[0] -ge $shown[$i] -and [long]$p[0] -lt $end -and $p[1] -eq $want[$i] } | Select-Object -Last 1
  # once read, it has to stay read: nothing else may show up while the picture doesn't change
  $first = $true; $seen = $false; foreach ($l in $log) { $p = $l -split ' '; if ([long]$p[0] -lt $shown[$i] -or [long]$p[0] -ge $end) { continue }; if ($p[1] -eq $want[$i]) { $seen = $true } elseif ($seen) { $bad++; Write-Output "sat $i made up: $l" } }
  if ($hit) { Write-Output "sat $i said: $([long]($hit -split ' ')[0] - $shown[$i]) ms, $hit" } else { $bad++; Write-Output "sat $i said: nothing for $($want[$i])" }
}
if (-not ($log -match "\[mate in 2\]")) { $bad++; Write-Output "sat 0 said: never read the puzzle's words" }
if ($bad) { $log; throw "lost the board $bad times" }
