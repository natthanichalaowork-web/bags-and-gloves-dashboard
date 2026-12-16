<#
  Scans the Design share and sends the storage numbers and the full folder/file list to the dashboard's
  Apps Script, which shows them only to signed-in people on the marketing list.
  Runs weekly from Task Scheduler (see Install-WeeklyTask.ps1). Works on Windows PowerShell 5.1.

  Needs config.json next to this file (never commit it):
    { "sharePath": "\\\\server\\Design", "apiUrl": "https://script.google.com/macros/s/.../exec", "key": "..." }
  Optional guide.json next to it: { "desc": { "<top folder>": "what is inside" }, "quick": [ ["Title", ["path\\below\\share", ...]], ... ] }

  -DryRun writes the payload to payload.json instead of sending it.
  -Force uploads even when the scan found far fewer files than last time (normally refused, see below).
#>
param([switch]$DryRun, [switch]$Force)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $here 'last-run.log'
function Write-Log($m) { $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m; Add-Content -LiteralPath $log -Value $line -Encoding UTF8; Write-Output $line }
if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 200KB) {   # keep the log small
  $keep = Get-Content -LiteralPath $log -Encoding UTF8 | Select-Object -Last 300; Set-Content -LiteralPath $log -Value $keep -Encoding UTF8 }

try {
  $cfgPath = Join-Path $here 'config.json'
  if (-not (Test-Path -LiteralPath $cfgPath)) { throw "config.json is missing next to this script" }
  $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not $cfg.sharePath -or -not $cfg.apiUrl) { throw 'config.json needs sharePath and apiUrl' }
  if (-not $DryRun -and (-not $cfg.key -or $cfg.key -like 'PASTE*')) { throw 'config.json still has no sync key: run setupDriveSync in the Apps Script and paste the key from its log' }
  $root = $cfg.sharePath.TrimEnd('\')
  if (-not (Test-Path -LiteralPath $root)) { throw "Cannot reach $root (is this PC on the office network?)" }
  Write-Log "Scan started: $root"
  $sw = [Diagnostics.Stopwatch]::StartNew()

  $junk = @{ 'thumbs.db' = 1; '.ds_store' = 1; 'desktop.ini' = 1 }
  $kindOf = @{}
  @{ img = 'jpg jpeg png heic webp gif tif tiff bmp svg raw cr2 arw nef dng'; vid = 'mov mp4 avi mkv mts m4v wmv mxf'
     design = 'ai psd indd idml eps prproj aep cdr fig xd sketch pdf'; doc = 'xlsx xls docx doc pptx ppt csv txt msg'
     font = 'ttf otf woff woff2 ttc'; audio = 'wav mp3 m4a aac aif aiff' }.GetEnumerator() | ForEach-Object {
    foreach ($e in $_.Value.Split(' ')) { $kindOf['.' + $e] = $_.Key } }

  # ---- walk the share: folders get an index; a parent always has a lower index than its children ----
  $names = New-Object 'System.Collections.Generic.List[string]'
  $parents = New-Object 'System.Collections.Generic.List[int]'
  $files = New-Object 'System.Collections.Generic.List[object]'      # per folder: list of [name, size, date]
  $paths = New-Object 'System.Collections.Generic.List[string]'
  $names.Add('Design'); $parents.Add(-1); $files.Add($null); $paths.Add('')
  $stack = New-Object 'System.Collections.Generic.Stack[object]'
  $stack.Push(@(0, (New-Object IO.DirectoryInfo($root))))
  $skipped = 0
  while ($stack.Count) {
    $item = $stack.Pop(); $id = $item[0]; $dir = $item[1]
    try { $entries = $dir.GetFileSystemInfos() } catch { $skipped++; continue }
    $list = New-Object 'System.Collections.Generic.List[object]'
    foreach ($en in $entries) {
      if ($en -is [IO.DirectoryInfo]) {
        if ($en.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }   # shortcuts/junctions could loop forever
        $cid = $names.Count
        $names.Add($en.Name); $parents.Add($id); $files.Add($null)
        $paths.Add($(if ($paths[$id]) { $paths[$id] + '\' + $en.Name } else { $en.Name }))
        $stack.Push(@($cid, $en))
      } else {
        $n = $en.Name
        if ($junk.ContainsKey($n.ToLower()) -or $n.StartsWith('._')) { continue }
        $list.Add(@($n, [int64]$en.Length, $en.LastWriteTime.ToString('yyyy-MM-dd')))
      }
    }
    $files[$id] = $list
  }
  $n = $names.Count
  Write-Log ("Walked {0} folders in {1:n0} s ({2} unreadable)" -f ($n - 1), $sw.Elapsed.TotalSeconds, $skipped)

  # ---- totals per folder, rolled up to the parents ----
  $totF = New-Object 'int64[]' $n; $totB = New-Object 'int64[]' $n; $latest = New-Object 'string[]' $n
  $kinds = New-Object 'object[]' $n; $direct = New-Object 'int[]' $n
  $children = New-Object 'object[]' $n
  for ($i = 0; $i -lt $n; $i++) {
    $latest[$i] = ''; $k = @{}; $kinds[$i] = $k
    $lst = $files[$i]
    if ($lst) {
      $direct[$i] = $lst.Count
      foreach ($x in $lst) {
        $totF[$i]++; $totB[$i] += $x[1]
        if ($x[2] -gt $latest[$i]) { $latest[$i] = $x[2] }
        $kk = $kindOf[[IO.Path]::GetExtension($x[0]).ToLower()]; if (-not $kk) { $kk = 'other' }
        $k[$kk] = 1 + [int]$k[$kk]
      }
    }
    if ($i -gt 0) { $p = $parents[$i]; if (-not $children[$p]) { $children[$p] = New-Object 'System.Collections.Generic.List[int]' }; $children[$p].Add($i) }
  }
  for ($i = $n - 1; $i -gt 0; $i--) {
    $p = $parents[$i]
    $totF[$p] += $totF[$i]; $totB[$p] += $totB[$i]
    if ($latest[$i] -gt $latest[$p]) { $latest[$p] = $latest[$i] }
    foreach ($kv in $kinds[$i].GetEnumerator()) { $kinds[$p][$kv.Key] = $kv.Value + [int]$kinds[$p][$kv.Key] }
  }

  # ---- build the index JSON by hand (fast on 100k entries) ----
  function J([string]$s) {
    if ($s -notmatch '[\x00-\x1f"\\<]') { return '"' + $s + '"' }
    $sb2 = New-Object Text.StringBuilder ($s.Length + 2)
    [void]$sb2.Append('"')
    foreach ($ch in $s.ToCharArray()) {
      switch ($ch) { '"' { [void]$sb2.Append('\"') } '\' { [void]$sb2.Append('\\') } default {
        if ([int]$ch -lt 32 -or $ch -eq '<') { [void]$sb2.Append('\u' + ([int]$ch).ToString('x4')) } else { [void]$sb2.Append($ch) } } }
    }
    [void]$sb2.Append('"'); $sb2.ToString()
  }
  $scannedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
  $sb = New-Object Text.StringBuilder (8MB)
  [void]$sb.Append('{"root":').Append((J $root)).Append(',"scannedAt":').Append((J $scannedAt)).Append(',"f":[')
  for ($i = 0; $i -lt $n; $i++) {
    if ($i) { [void]$sb.Append(',') }
    $ks = ($kinds[$i].GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 4 | ForEach-Object { $_.Key + ':' + $_.Value }) -join ','
    [void]$sb.Append('[').Append((J $names[$i])).Append(',').Append($parents[$i]).Append(',').Append($totF[$i]).Append(',').Append($totB[$i]).Append(',').Append((J $latest[$i])).Append(',').Append((J $ks)).Append(',').Append($direct[$i]).Append(']')
  }
  [void]$sb.Append('],"c":{')
  $first = $true
  for ($i = 0; $i -lt $n; $i++) {
    if (-not $children[$i]) { continue }
    $sorted = $children[$i] | Sort-Object { $names[$_].ToLower() }
    if (-not $first) { [void]$sb.Append(',') }; $first = $false
    [void]$sb.Append('"').Append($i).Append('":[').Append(($sorted -join ',')).Append(']')
  }
  [void]$sb.Append('},"x":{')
  $first = $true
  for ($i = 0; $i -lt $n; $i++) {
    $lst = $files[$i]; if (-not $lst -or -not $lst.Count) { continue }
    if (-not $first) { [void]$sb.Append(',') }; $first = $false
    [void]$sb.Append('"').Append($i).Append('":[')
    $j = 0
    $lst.Sort([Comparison[object]]{ param($a, $b) [string]::Compare([string]$a[0], [string]$b[0], $true) })   # sort in place: piping would unroll each [name,size,date]
    foreach ($x in $lst) {
      if ($j++) { [void]$sb.Append(',') }
      [void]$sb.Append('[').Append((J $x[0])).Append(',').Append($x[1]).Append(',').Append((J $x[2])).Append(']')
    }
    [void]$sb.Append(']')
  }
  [void]$sb.Append('}')
  $guidePath = Join-Path $here 'guide.json'
  if (Test-Path -LiteralPath $guidePath) {
    $g = Get-Content -LiteralPath $guidePath -Raw -Encoding UTF8 | ConvertFrom-Json
    [void]$sb.Append(',"guide":').Append(($g | ConvertTo-Json -Depth 6 -Compress))
  }
  [void]$sb.Append('}')

  # ---- gzip + base64 ----
  $bytes = [Text.Encoding]::UTF8.GetBytes($sb.ToString())
  $ms = New-Object IO.MemoryStream
  $gz = New-Object IO.Compression.GZipStream($ms, [IO.Compression.CompressionMode]::Compress)
  $gz.Write($bytes, 0, $bytes.Length); $gz.Close()
  $b64 = [Convert]::ToBase64String($ms.ToArray())

  # ---- summary: storage numbers only ----
  $fso = New-Object -ComObject Scripting.FileSystemObject
  $drv = $fso.GetFolder($root).Drive
  $top = @(); foreach ($c in ($children[0] | Sort-Object { -$totB[$_] } | Select-Object -First 6)) { $top += ,@($names[$c], $totB[$c], $totF[$c]) }
  $summary = [ordered]@{ scannedAt = $scannedAt; diskTotal = [int64]$drv.TotalSize; diskFree = [int64]$drv.FreeSpace
                         designBytes = $totB[0]; files = $totF[0]; folders = $n - 1; top = $top }
  $payload = '{"action":"driveSync","key":' + (J ([string]$cfg.key)) + ',"summary":' + ($summary | ConvertTo-Json -Depth 4 -Compress) + ',"index":"' + $b64 + '"}'
  Write-Log ("Index {0:n1} MB raw, {1:n1} MB sent; {2:n0} files, {3:n1} GB" -f ($bytes.Length / 1MB), ($payload.Length / 1MB), $totF[0], ($totB[0] / 1GB))

  # Safety: if the share was only half reachable, the scan finds far fewer files. Do not replace a good list with that.
  $countFile = Join-Path $here 'last-count.txt'
  $prev = 0; if (Test-Path -LiteralPath $countFile) { [int64]::TryParse((Get-Content -LiteralPath $countFile -Raw).Trim(), [ref]$prev) | Out-Null }
  if (-not $Force -and $prev -gt 0 -and $totF[0] -lt $prev * 0.5) {
    throw ("Scan found {0:n0} files, under half of last time ({1:n0}). Not uploaded, in case the share was only partly reachable. If files really were removed, run with -Force." -f $totF[0], $prev) }

  if ($DryRun) { [IO.File]::WriteAllText((Join-Path $here 'payload.json'), $payload, (New-Object Text.UTF8Encoding $false)); Write-Log 'Dry run: payload.json written, nothing sent'; return }

  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $body = [Text.Encoding]::UTF8.GetBytes($payload)
  $res = $null
  for ($try = 1; $try -le 3; $try++) {
    try {
      $res = Invoke-RestMethod -Uri $cfg.apiUrl -Method Post -Body $body -ContentType 'text/plain; charset=utf-8' -TimeoutSec 300
      if ($res -is [string]) { throw ('Unexpected reply (not JSON): ' + $res.Substring(0, [Math]::Min(200, $res.Length))) }
      break
    } catch {
      Write-Log "Upload attempt $try failed: $($_.Exception.Message)"
      if ($try -eq 3) { throw 'Upload failed 3 times' }
      Start-Sleep -Seconds (60 * $try)
    }
  }
  if ($res.ok) {
    Set-Content -LiteralPath $countFile -Value $totF[0]
    Write-Log "Uploaded. Dashboard now shows the scan from $scannedAt"
  } else { throw "Upload refused: $($res.error)" }
} catch {
  Write-Log "FAILED: $($_.Exception.Message)"
  exit 1
}
