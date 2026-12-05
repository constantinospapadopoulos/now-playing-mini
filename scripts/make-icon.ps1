# Draws icon.png (256x256): rounded square in the player's default blue -> lavender gradient, white music note.
# Run again after editing to redraw: powershell -ExecutionPolicy Bypass -File scripts\make-icon.ps1
Add-Type -AssemblyName System.Drawing
$S = 256
$bmp = New-Object Drawing.Bitmap $S, $S
$g = [Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'

# Rounded square background
$r = 56
$bg = New-Object Drawing.Drawing2D.GraphicsPath
$bg.AddArc(0, 0, $r, $r, 180, 90); $bg.AddArc($S - $r - 1, 0, $r, $r, 270, 90)
$bg.AddArc($S - $r - 1, $S - $r - 1, $r, $r, 0, 90); $bg.AddArc(0, $S - $r - 1, $r, $r, 90, 90)
$bg.CloseFigure()
$grad = New-Object Drawing.Drawing2D.LinearGradientBrush ([Drawing.Point]::new(0, 0)), ([Drawing.Point]::new($S, $S)),
  ([Drawing.Color]::FromArgb(110, 140, 255)), ([Drawing.Color]::FromArgb(175, 120, 245))
$g.FillPath($grad, $bg)

# Music note: two heads, two stems, a thick beam (drawn bold so it still reads at 16 px)
$w = [Drawing.Brushes]::White
$g.FillEllipse($w, 52, 158, 64, 50)
$g.FillEllipse($w, 140, 138, 64, 50)
$g.FillRectangle($w, 98, 62, 18, 122)
$g.FillRectangle($w, 186, 42, 18, 122)
$beam = New-Object Drawing.Drawing2D.GraphicsPath
$beam.AddPolygon([Drawing.Point[]]@([Drawing.Point]::new(98, 62), [Drawing.Point]::new(204, 42),
  [Drawing.Point]::new(204, 76), [Drawing.Point]::new(98, 96)))
$g.FillPath($w, $beam)

$bmp.Save((Join-Path $PSScriptRoot '..\src\icon.png'), [Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
'icon.png written'
