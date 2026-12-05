# Helper that talks to Windows' media controls (the same thing behind the media pop-up) for the Spotify desktop app.
# main.js starts this once and keeps it running. Protocol: one command per line on stdin
# (state | playpause | next | previous | volume | volume <0-100>), one JSON line back on stdout per command.

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8  # song titles can contain any character
Add-Type -AssemblyName System.Runtime.WindowsRuntime, System.Drawing
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]

# WinRT calls are async; PowerShell 5.1 can only wait on them by turning them into .NET Tasks.
$asTask = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
}
function Wait-Op($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(-1)
  $task.Result
}

$manager = Wait-Op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) `
  ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

# Covers both the normal installer ("Spotify.exe") and the Microsoft Store version ("SpotifyAB...").
function Get-SpotifySession {
  $manager.GetSessions() | Where-Object { $_.SourceAppUserModelId -like '*Spotify*' } | Select-Object -First 1
}

# Spotify pads the cover with transparency and puts its logo underneath; crop back to the square cover.
function Get-CroppedCover([byte[]]$bytes) {
  $img = New-Object Drawing.Bitmap (New-Object IO.MemoryStream (, $bytes))
  try {
    $row = [int]($img.Height * 0.4)
    $left = 0
    while ($left -lt $img.Width -and $img.GetPixel($left, $row).A -lt 200) { $left++ }
    $right = $img.Width - 1
    while ($right -gt $left -and $img.GetPixel($right, $row).A -lt 200) { $right-- }
    $size = $right - $left + 1
    if ($left -eq 0 -or $size -ge $img.Height) { return $bytes } # no padding: it's already just the cover
    $top = 0
    while ($top -lt $img.Height -and $img.GetPixel($left + [int]($size / 2), $top).A -lt 200) { $top++ }
    $crop = $img.Clone((New-Object Drawing.Rectangle $left, $top, $size, ([math]::Min($size, $img.Height - $top))), $img.PixelFormat)
    $out = New-Object IO.MemoryStream
    $crop.Save($out, [Drawing.Imaging.ImageFormat]::Png)
    $crop.Dispose()
    return $out.ToArray()
  } finally { $img.Dispose() }
}

# Cover art is only re-read when the song changes; reading it every poll would be wasteful.
$artKey = $null
$art = ''
function Get-Art($props, $key) {
  if ($key -eq $script:artKey) { return $script:art }
  # Only cache a successful read: right after a track change Spotify may not have the cover ready yet.
  if (-not $props.Thumbnail) { return '' }
  try {
    $stream = Wait-Op ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    $memory = New-Object IO.MemoryStream
    # PowerShell can't match the WinRT stream to an overload on its own, so pick it by exact type.
    $toStream = [IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
    $toStream.Invoke($null, @($stream)).CopyTo($memory)
    $script:art = 'data:image/png;base64,' + [Convert]::ToBase64String((Get-CroppedCover $memory.ToArray()))
    $script:artKey = $key
    return $script:art
  } catch { return '' }
}

function Get-State {
  $session = Get-SpotifySession
  if (-not $session) { return @{ noSpotify = $true } }
  $props = Wait-Op ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  if (-not $props.Title) { return @{ nothing = $true } }
  $timeline = $session.GetTimelineProperties()
  $playing = $session.GetPlaybackInfo().PlaybackStatus -eq 'Playing'
  # Windows reports the position as of LastUpdatedTime; add the time since then if the song is playing.
  $position = $timeline.Position.TotalMilliseconds
  if ($playing) { $position += ([DateTimeOffset]::Now - $timeline.LastUpdatedTime).TotalMilliseconds }
  @{
    isPlaying  = $playing
    progressMs = [math]::Max(0, [math]::Round($position))
    durationMs = [math]::Round($timeline.EndTime.TotalMilliseconds)
    title      = $props.Title
    artist     = $props.Artist
    album      = $props.AlbumTitle
    art        = Get-Art $props "$($props.Artist)|$($props.Title)"
  }
}

# ---------- volume ----------
# Windows media controls have no volume, so this uses Core Audio's per-app volume: Spotify's slider in the
# Volume Mixer. Only the interface methods we call are declared; the _ placeholders keep the COM method order.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { void _EnumAudioEndpoints(); void GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device); }

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { void Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object result); }

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 { void _GetAudioSessionControl(); void _GetSimpleAudioVolume(); void GetSessionEnumerator(out IAudioSessionEnumerator sessions); }

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator { void GetCount(out int count); void GetSession(int index, out IAudioSessionControl2 session); }

[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
  void _1(); void _2(); void _3(); void _4(); void _5(); void _6(); void _7(); void _8(); void _9(); // IAudioSessionControl
  void _GetSessionIdentifier(); void _GetSessionInstanceIdentifier();
  void GetProcessId(out uint pid);
}

[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume { void SetMasterVolume(float level, ref Guid context); void GetMasterVolume(out float level); }

public static class SpotifyVolume {
  // Every audio session on the default output device that belongs to a Spotify process (there can be several).
  static List<ISimpleAudioVolume> Sessions() {
    var pids = new HashSet<uint>(Process.GetProcessesByName("Spotify").Select(p => (uint)p.Id));
    var found = new List<ISimpleAudioVolume>();
    if (pids.Count == 0) return found;
    IMMDevice device;
    ((IMMDeviceEnumerator)new MMDeviceEnumeratorCom()).GetDefaultAudioEndpoint(0, 1, out device); // render, multimedia
    Guid iid = typeof(IAudioSessionManager2).GUID;
    object manager;
    device.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out manager);
    IAudioSessionEnumerator sessions;
    ((IAudioSessionManager2)manager).GetSessionEnumerator(out sessions);
    int count;
    sessions.GetCount(out count);
    for (int i = 0; i < count; i++) {
      IAudioSessionControl2 session;
      sessions.GetSession(i, out session);
      uint pid;
      session.GetProcessId(out pid);
      if (pids.Contains(pid)) found.Add((ISimpleAudioVolume)session);
    }
    return found;
  }

  // 0-100, or -1 when Spotify has no audio session yet (not open, or never played anything).
  public static int Get() {
    var sessions = Sessions();
    if (sessions.Count == 0) return -1;
    float level;
    sessions[0].GetMasterVolume(out level);
    return (int)Math.Round(level * 100);
  }

  public static int Set(int percent) {
    Guid context = Guid.Empty;
    foreach (var s in Sessions()) s.SetMasterVolume(percent / 100f, ref context);
    return Get();
  }
}
'@

function Get-Volume {
  try { $v = [SpotifyVolume]::Get() } catch { return $null } # volume trouble must never break the song info
  if ($v -lt 0) { $null } else { $v }
}

function Set-Volume([int]$percent) {
  $v = [SpotifyVolume]::Set($percent)
  if ($v -lt 0) { $null } else { $v }
}

function Send-Command($name) {
  $session = Get-SpotifySession
  if (-not $session) { return @{ error = 'Spotify isn''t open on this PC' } }
  $op = switch ($name) {
    'playpause' { $session.TryTogglePlayPauseAsync() }
    'next'      { $session.TrySkipNextAsync() }
    'previous'  { $session.TrySkipPreviousAsync() }
  }
  if (Wait-Op $op ([bool])) { @{} } else { @{ error = 'Spotify ignored that button' } }
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $result = if ($line -eq 'state') { $s = Get-State; $s.volume = Get-Volume; $s }
      elseif ($line -eq 'volume') { @{ volume = Get-Volume } }
      elseif ($line -match '^volume (\d{1,3})$' -and [int]$Matches[1] -le 100) { @{ volume = Set-Volume ([int]$Matches[1]) } }
      else { Send-Command $line }
  } catch {
    $result = @{ error = "Windows media error: $($_.Exception.Message)" }
  }
  [Console]::Out.WriteLine(($result | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
