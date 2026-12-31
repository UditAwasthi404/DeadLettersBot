# Windows-only integration fixture. Never capture the user's desktop or target external handles.
$ErrorActionPreference="Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Speech
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FixtureInput {
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
}
"@
$form=New-Object Windows.Forms.Form
$form.ClientSize=New-Object Drawing.Size 800,480
$form.FormBorderStyle="None"
$form.BackColor="White"
$button=New-Object Windows.Forms.Button
$button.SetBounds(190,80,420,150)
$button.FlatStyle="System"
$button.Text="START"
$button.BackColor="RoyalBlue"
$button.ForeColor="White"
$button.Font=New-Object Drawing.Font "Arial",38
$edit=New-Object Windows.Forms.TextBox
$edit.SetBounds(100,315,600,80)
$edit.Font=New-Object Drawing.Font "Arial",34
$button.Add_Click({$button.Text="READY";$button.BackColor="SeaGreen"})
$form.Controls.AddRange(@($button,$edit))
$null=$form.Handle
$null=$button.Handle
$null=$edit.Handle
$edit.Select()
$bmp=New-Object Drawing.Bitmap 800,480
$speech=New-Object System.Speech.Synthesis.SpeechSynthesizer
$fmt=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo 16000,Sixteen,Mono
try {
  :outer while($line=[Console]::ReadLine()){
    $cmd=$line | ConvertFrom-Json
    switch($cmd.action){
      "ask" {
        $stream=New-Object IO.MemoryStream
        $speech.SetOutputToAudioStream($stream,$fmt)
        $speech.Speak([string]$cmd.question)
        $speech.SetOutputToNull()
        [Console]::WriteLine([Convert]::ToBase64String($stream.ToArray()))
        $stream.Dispose()
        continue outer
      }
      "frame" {
        $form.DrawToBitmap($bmp,$form.ClientRectangle)
        $stream=New-Object IO.MemoryStream
        $bmp.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
        [Console]::WriteLine([Convert]::ToBase64String($stream.ToArray()))
        $stream.Dispose()
        continue outer
      }
      "click" {
        $p=New-Object Drawing.Point ([int]$cmd.x),([int]$cmd.y)
        if($button.Bounds.Contains($p)){
          $xy=[IntPtr](($p.X-$button.Left)+65536*($p.Y-$button.Top))
          [void][FixtureInput]::SendMessage($button.Handle,513,[IntPtr]1,$xy)
          [void][FixtureInput]::SendMessage($button.Handle,514,[IntPtr]0,$xy)
        }
      }
      "type" {
        foreach($c in ([string]$cmd.text).ToCharArray()){
          [void][FixtureInput]::SendMessage($edit.Handle,258,[IntPtr][int]$c,[IntPtr]1)
        }
      }
      "key" {
        if($cmd.key -eq "home"){
          [void][FixtureInput]::SendMessage($edit.Handle,256,[IntPtr]36,[IntPtr]1)
          [void][FixtureInput]::SendMessage($edit.Handle,257,[IntPtr]36,[IntPtr]1)
        }
      }
      default {throw "Unknown fixture command"}
    }
    [Console]::WriteLine((@{clicked=($button.Text -eq "READY");value=$edit.Text;caret=$edit.SelectionStart}|ConvertTo-Json -Compress))
  }
} finally { $speech.Dispose(); $bmp.Dispose(); $form.Dispose() }

