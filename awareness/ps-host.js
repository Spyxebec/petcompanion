const { spawn } = require('child_process');

const COMMAND_TIMEOUT_MS = 2000;
const MEETING_PROCS = ['zoom', 'teams', 'ms-teams', 'discord', 'slack', 'webex'];
const MEETING_KEYWORDS_RE = /\b(meeting|call|huddle)\b/i;

function buildInitScript() {
  return `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PetWinApi {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)]
  public struct GUITHREADINFO {
    public uint cbSize;
    public uint flags;
    public IntPtr hwndActive;
    public IntPtr hwndFocus;
    public IntPtr hwndCapture;
    public IntPtr hwndMenuOwner;
    public IntPtr hwndMoveSize;
    public IntPtr hwndCaret;
    public RECT rcCaret;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint idThread, ref GUITHREADINFO lpgui);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
}
"@
function Get-PetSample {
  $fg = [PetWinApi]::GetForegroundWindow()
  $fgPid = [uint32]0
  $app = $null
  $title = $null
  $fullscreen = $null
  if ($fg -ne [IntPtr]::Zero) {
    [void][PetWinApi]::GetWindowThreadProcessId($fg, [ref]$fgPid)
    if ($fgPid -gt 0) {
      $proc = Get-Process -Id $fgPid -ErrorAction SilentlyContinue
      if ($proc) { $app = $proc.ProcessName }
    }
    $len = [PetWinApi]::GetWindowTextLength($fg)
    if ($len -gt 0) {
      $sb = New-Object System.Text.StringBuilder ($len + 1)
      [void][PetWinApi]::GetWindowText($fg, $sb, $sb.Capacity)
      $title = $sb.ToString()
    }
    $rect = New-Object PetWinApi+RECT
    if ([PetWinApi]::GetWindowRect($fg, [ref]$rect)) {
      $scr = [System.Windows.Forms.Screen]::FromHandle($fg).Bounds
      $w = $rect.Right - $rect.Left
      $h = $rect.Bottom - $rect.Top
      $style = [PetWinApi]::GetWindowLong($fg, -16)
      $hasCaption = ($style -band 0x00C00000) -eq 0x00C00000
      if ($w -ge $scr.Width -and $h -ge $scr.Height -and -not $hasCaption) {
        $fullscreen = $true
      } else {
        $fullscreen = $false
      }
    }
  }
  $idleSec = 0
  $lii = New-Object PetWinApi+LASTINPUTINFO
  $lii.cbSize = [uint32][System.Runtime.InteropServices.Marshal]::SizeOf($lii)
  if ([PetWinApi]::GetLastInputInfo([ref]$lii)) {
    $tick = [uint32]([Environment]::TickCount -band 0xFFFFFFFF)
    $idleSec = [Math]::Floor(($tick - $lii.dwTime) / 1000)
    if ($idleSec -lt 0) { $idleSec = 0 }
  }
  $meeting = $false
  $meetingProcs = @('zoom','teams','ms-teams','discord','slack','webex')
  $procs = Get-Process -Name $meetingProcs -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
  foreach ($p in $procs) {
    $t = $p.MainWindowTitle
    if ($t -and ($t -match '\\b(meeting|call|huddle)\\b')) {
      $meeting = $true
      break
    }
  }
  $psInfo = [System.Windows.Forms.SystemInformation]::PowerStatus
  $onBattery = ($psInfo.PowerLineStatus -eq [System.Windows.Forms.PowerLineStatus]::Offline)
  $batteryPct = $null
  if ($psInfo.BatteryLifePercent -le 1.0 -and $psInfo.BatteryLifePercent -ge 0) {
    $batteryPct = [Math]::Round($psInfo.BatteryLifePercent * 100)
  }
  $obj = [ordered]@{
    ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    app = $app
    title = $title
    idleSec = $idleSec
    fullscreen = $fullscreen
    meeting = $meeting
    onBattery = $onBattery
    batteryPct = $batteryPct
    confidence = 'high'
  }
  return ($obj | ConvertTo-Json -Compress)
}
function Get-PetCaret {
  $fg = [PetWinApi]::GetForegroundWindow()
  $fgPid = [uint32]0
  $app = $null
  $hasCaret = $false
  $caretRect = $null
  $fgRect = $null
  $source = 'none'
  $coords = 'logical'
  if ($fg -ne [IntPtr]::Zero) {
    $tid = [PetWinApi]::GetWindowThreadProcessId($fg, [ref]$fgPid)
    if ($fgPid -gt 0) {
      $proc = Get-Process -Id $fgPid -ErrorAction SilentlyContinue
      if ($proc) { $app = $proc.ProcessName }
    }
    $wr = New-Object PetWinApi+RECT
    if ([PetWinApi]::GetWindowRect($fg, [ref]$wr)) {
      $fgRect = [ordered]@{ left = $wr.Left; top = $wr.Top; right = $wr.Right; bottom = $wr.Bottom }
    }
    # 1. Fast native Win32 caret (classic Notepad, WordPad, WinForms, native EDIT controls)
    $gti = New-Object PetWinApi+GUITHREADINFO
    $gti.cbSize = [uint32][System.Runtime.InteropServices.Marshal]::SizeOf($gti)
    if ($tid -gt 0 -and [PetWinApi]::GetGUIThreadInfo($tid, [ref]$gti)) {
      if ($gti.hwndCaret -ne [IntPtr]::Zero) {
        $pt1 = New-Object PetWinApi+POINT
        $pt1.X = $gti.rcCaret.Left
        $pt1.Y = $gti.rcCaret.Top
        $pt2 = New-Object PetWinApi+POINT
        $pt2.X = $gti.rcCaret.Right
        $pt2.Y = $gti.rcCaret.Bottom
        if ([PetWinApi]::ClientToScreen($gti.hwndCaret, [ref]$pt1) -and [PetWinApi]::ClientToScreen($gti.hwndCaret, [ref]$pt2)) {
          $h = $pt2.Y - $pt1.Y
          if ($h -ge 2 -and $h -le 120) {
            $hasCaret = $true
            $source = 'caret'
            $coords = 'logical'
            $caretRect = [ordered]@{ left = $pt1.X; top = $pt1.Y; right = $pt2.X; bottom = $pt2.Y }
          }
        }
      }
    }
    # 2. Windows UI Automation fallback for modern editors & browsers (VS Code, Electron, Chrome, Firefox, Win11 Notepad)
    if (-not $hasCaret) {
      try {
        $el = [System.Windows.Automation.AutomationElement]::FocusedElement
        if ($null -ne $el -and $el.Current.IsOffscreen -eq $false) {
          $elPid = $el.Current.ProcessId
          if ($elPid -gt 0) { $fgPid = [uint32]$elPid }
          $tp = $null
          if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
            $ranges = $tp.GetSelection()
            if ($ranges -and $ranges.Length -gt 0) {
              $rects = $ranges[0].GetBoundingRectangles()
              if ($rects -and $rects.Length -gt 0) {
                $r = $rects[0]
                if ($r.Height -ge 2 -and $r.Height -le 120 -and -not [double]::IsInfinity($r.Left) -and -not [double]::IsNaN($r.Left)) {
                  $hasCaret = $true
                  $source = 'uia-caret'
                  $coords = 'physical'
                  $caretRect = [ordered]@{
                    left = [int][Math]::Round($r.Left)
                    top = [int][Math]::Round($r.Top)
                    right = [int][Math]::Round($r.Left + $r.Width)
                    bottom = [int][Math]::Round($r.Top + $r.Height)
                  }
                }
              }
            }
          }
          # 3. If TextPattern has no caret rect (collapsed caret in Chromium/Electron Edit box), use the focused Edit box itself
          if (-not $hasCaret) {
            $ct = $el.Current.ControlType.ProgrammaticName
            if ($ct -eq 'ControlType.Edit' -or $ct -eq 'ControlType.ComboBox') {
              $br = $el.Current.BoundingRectangle
              if (-not $br.IsEmpty -and $br.Height -ge 14 -and $br.Height -le 200 -and $br.Width -ge 40 -and -not [double]::IsInfinity($br.Left)) {
                $hasCaret = $true
                $source = 'uia-edit'
                $coords = 'physical'
                $caretRect = [ordered]@{
                  left = [int][Math]::Round($br.Left)
                  top = [int][Math]::Round($br.Top)
                  right = [int][Math]::Round($br.Left + $br.Width)
                  bottom = [int][Math]::Round($br.Top + $br.Height)
                }
              }
            }
          }
        }
      } catch {
        # Ignore transient UIA failures
      }
    }
  }
  $obj = [ordered]@{
    ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    pid = [int]$fgPid
    app = $app
    hasCaret = $hasCaret
    caretRect = $caretRect
    fgRect = $fgRect
    source = $source
    coords = $coords
  }
  return ($obj | ConvertTo-Json -Compress)
}
Write-Output '{"ready":true}'
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $cmd = $line.Trim()
  if ($cmd -eq 'EXIT') { break }
  if ($cmd -eq 'SAMPLE') {
    try {
      Write-Output (Get-PetSample)
    } catch {
      Write-Output '{"ts":0,"app":null,"title":null,"idleSec":0,"fullscreen":null,"meeting":false,"confidence":"low"}'
    }
  }
  if ($cmd -eq 'CARET') {
    try {
      Write-Output (Get-PetCaret)
    } catch {
      Write-Output '{"ts":0,"pid":0,"app":null,"hasCaret":false,"caretRect":null,"fgRect":null,"source":"none"}'
    }
  }
}
`;
}

class PersistentPowerShellHost {
  constructor({ onSpawn } = {}) {
    this.onSpawn = typeof onSpawn === 'function' ? onSpawn : null;
    this.proc = null;
    this.ready = false;
    this.buffer = '';
    this.pending = null;
    this.queue = [];
    this.respawnAttempts = 0;
    this.disposed = false;
  }

  _spawn() {
    if (this.disposed || process.platform !== 'win32') return false;
    if (this.proc && !this.proc.killed) return true;

    this.ready = false;
    this.buffer = '';
    if (this.onSpawn) this.onSpawn();

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', '-'],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }
    );
    this.proc = child;

    child.stdout.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      let nlIdx;
      while ((nlIdx = this.buffer.indexOf('\n')) !== -1) {
        const rawLine = this.buffer.slice(0, nlIdx).trim();
        this.buffer = this.buffer.slice(nlIdx + 1);
        if (!rawLine) continue;
        this._handleLine(rawLine);
      }
    });

    child.stderr.on('data', () => {
      // Suppress stderr noise; timeout/exit handles recovery
    });

    child.on('exit', () => {
      if (this.proc === child) {
        this.proc = null;
        this.ready = false;
      }
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        p.reject(new Error('PowerShell host exited'));
      }
      this._drainQueueWithError(new Error('PowerShell host exited'));
    });

    child.on('error', (err) => {
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        p.reject(err);
      }
    });

    child.stdin.write(`${buildInitScript()}\n`);
    return true;
  }

  _drainQueueWithError(err) {
    while (this.queue.length > 0) {
      const item = this.queue.shift();
      item.reject(err);
    }
  }

  _handleLine(rawLine) {
    let parsed = null;
    try {
      parsed = JSON.parse(rawLine);
    } catch {
      return;
    }
    if (parsed && parsed.ready === true) {
      this.ready = true;
      this.respawnAttempts = 0;
      this._pump();
      return;
    }
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      p.resolve(parsed);
      this._pump();
    }
  }

  _pump() {
    if (this.pending || !this.ready || !this.proc || this.queue.length === 0) return;
    const item = this.queue.shift();
    const timer = setTimeout(() => {
      if (this.pending === item) {
        this.pending = null;
        this.kill();
        item.reject(new Error('PowerShell host command timeout'));
      }
    }, COMMAND_TIMEOUT_MS);

    item.timer = timer;
    this.pending = item;
    try {
      this.proc.stdin.write(`${item.cmd}\n`);
    } catch (err) {
      clearTimeout(timer);
      this.pending = null;
      item.reject(err);
    }
  }

  _sendCommand(cmd) {
    return new Promise((resolve, reject) => {
      if (this.disposed || process.platform !== 'win32') {
        reject(new Error('Host unavailable'));
        return;
      }
      if (!this.proc) {
        this._spawn();
      }
      this.queue.push({ cmd, resolve, reject, timer: null });
      if (this.ready) {
        this._pump();
      }
    });
  }

  async sample() {
    if (process.platform !== 'win32') {
      return {
        ts: Date.now(),
        app: null,
        title: null,
        idleSec: 0,
        fullscreen: null,
        meeting: false,
        onBattery: false,
        batteryPct: null,
        confidence: 'none',
      };
    }

    try {
      return await this._sendCommand('SAMPLE');
    } catch {
      if (this.respawnAttempts < 1 && !this.disposed) {
        this.respawnAttempts += 1;
        this.kill();
        this._spawn();
        try {
          return await this._sendCommand('SAMPLE');
        } catch {
          // Fall through to low-confidence fallback
        }
      }
      return {
        ts: Date.now(),
        app: null,
        title: null,
        idleSec: 0,
        fullscreen: null,
        meeting: false,
        onBattery: false,
        batteryPct: null,
        confidence: 'low',
      };
    }
  }

  async sampleCaret() {
    if (process.platform !== 'win32') {
      return {
        ts: Date.now(),
        pid: 0,
        app: null,
        hasCaret: false,
        caretRect: null,
        fgRect: null,
        source: 'none',
      };
    }
    try {
      return await this._sendCommand('CARET');
    } catch {
      return {
        ts: Date.now(),
        pid: 0,
        app: null,
        hasCaret: false,
        caretRect: null,
        fgRect: null,
        source: 'none',
      };
    }
  }

  kill() {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = null;
    }
    this.ready = false;
    if (this.proc) {
      try {
        this.proc.stdin.write('EXIT\n');
      } catch {
        // Ignore
      }
      try {
        this.proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
      this.proc = null;
    }
  }

  dispose() {
    this.disposed = true;
    this.kill();
  }
}

module.exports = {
  PersistentPowerShellHost,
  MEETING_PROCS,
  MEETING_KEYWORDS_RE,
};
