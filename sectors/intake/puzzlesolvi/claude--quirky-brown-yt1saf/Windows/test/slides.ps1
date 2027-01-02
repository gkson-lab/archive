# shows sit\0.png to sit\6.png on the screen, five seconds each, and notes when
param($dir)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form; $f.FormBorderStyle = 'None'; $f.AutoScaleMode = 'None'; $f.StartPosition = 'Manual'; $f.Location = '0,0'; $f.Size = '1024,768'; $f.TopMost = $true; $f.BackgroundImageLayout = 'None'
$script:i = -1; $t = New-Object Windows.Forms.Timer; $t.Interval = 100
$t.Add_Tick({ $t.Interval = 5000; $script:i++; if ($script:i -gt 6) { $f.Close() } else { $f.BackgroundImage = [Drawing.Image]::FromFile("$dir\sit\$($script:i).png"); Add-Content "$dir\shown.txt" "$([Environment]::TickCount) $($script:i)" } })
$t.Start(); $f.ShowDialog()
