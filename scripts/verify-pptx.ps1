<#
.SYNOPSIS
  Developer check: open .pptx files in Microsoft PowerPoint (read-only, no window), list each
  slide's layout, text and notes, export every slide as a PNG, and optionally save a copy as
  PowerPoint writes it (for the import tests). Windows with PowerPoint installed only.

.EXAMPLE
  cargo test export_deck_sample -- --ignored   (with EDUDESK_PPTX_SAMPLE set to a folder)
  Set-ExecutionPolicy -Scope Process Bypass
  & .\scripts\verify-pptx.ps1 -Path "src-tauri\target\pptx-check\deck-clean.pptx","src-tauri\target\pptx-check\deck-dark.pptx" -Png src-tauri\target\pptx-check\png
  (Call it with & as above to pass several files: powershell -File turns the comma list into one name.)
#>
param(
  [Parameter(Mandatory = $true)][string[]]$Path,
  [string]$Png = "",
  [string]$SaveCopy = ""
)
$ErrorActionPreference = "Stop"

# Only quit PowerPoint at the end if this script started it.
$wasRunning = @(Get-Process POWERPNT -ErrorAction SilentlyContinue).Count -gt 0
$app = New-Object -ComObject PowerPoint.Application
$failed = 0
try {
  foreach ($p in $Path) {
    $full = (Resolve-Path $p).Path
    Write-Output "=== $full"
    try {
      # ReadOnly, Untitled, WithWindow = false
      $pres = $app.Presentations.Open($full, -1, 0, 0)
    } catch {
      Write-Output "FAILED to open: $($_.Exception.Message)"
      $failed++
      continue
    }
    try {
      Write-Output ("slides: {0}  size: {1} x {2} pt" -f $pres.Slides.Count, $pres.PageSetup.SlideWidth, $pres.PageSetup.SlideHeight)
      foreach ($s in $pres.Slides) {
        $hidden = if ($s.SlideShowTransition.Hidden) { " (hidden)" } else { "" }
        Write-Output ("-- slide {0}: layout '{1}'{2}" -f $s.SlideIndex, $s.CustomLayout.Name, $hidden)
        foreach ($sh in $s.Shapes) {
          $kind = if ($sh.Type -eq 14) { "placeholder" } else { "shape" }
          if ($sh.HasTextFrame -and $sh.TextFrame.HasText) {
            $t = $sh.TextFrame.TextRange.Text -replace "`r", " / "
            Write-Output ("   [{0}] {1}: {2}" -f $kind, $sh.Name, $t)
          } elseif ($sh.Type -eq 13 -or ($sh.Type -eq 14 -and $sh.PlaceholderFormat.ContainedType -eq 13)) {
            Write-Output ("   [{0}] {1}: picture {2:N0} x {3:N0}" -f $kind, $sh.Name, $sh.Width, $sh.Height)
          }
        }
        if ($s.HasNotesPage) {
          foreach ($sh in $s.NotesPage.Shapes) {
            if ($sh.Type -eq 14 -and $sh.PlaceholderFormat.Type -eq 2 -and $sh.TextFrame.HasText) {
              Write-Output ("   notes: " + ($sh.TextFrame.TextRange.Text -replace "`r", " / "))
            }
          }
        }
      }
      if ($Png -ne "") {
        $dir = Join-Path $Png ([IO.Path]::GetFileNameWithoutExtension($full))
        New-Item -ItemType Directory -Force $dir | Out-Null
        foreach ($s in $pres.Slides) {
          $s.Export((Join-Path (Resolve-Path $dir).Path ("slide{0:D2}.png" -f $s.SlideIndex)), "PNG", 1280, 720)
        }
        Write-Output "pictures: $dir"
      }
      if ($SaveCopy -ne "") {
        $target = [IO.Path]::GetFullPath($SaveCopy)
        $pres.SaveCopyAs($target, 24)  # ppSaveAsOpenXMLPresentation
        Write-Output "saved copy: $target"
      }
    } finally {
      $pres.Close()
    }
  }
} finally {
  if (-not $wasRunning) { $app.Quit() }
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
if ($failed -gt 0) { exit 1 }
