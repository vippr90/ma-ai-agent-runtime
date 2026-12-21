$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class MAWindowNative { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); }
"@
$script:ElementRefs = @{}
function Get-WindowElement([string]$Handle) {
  $number=0
  if (-not [int]::TryParse($Handle,[ref]$number)) { throw "INVALID_WINDOW_HANDLE" }
  $root=[System.Windows.Automation.AutomationElement]::RootElement
  foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)) {
    try { if ($window.Current.NativeWindowHandle -eq $number) { return $window } } catch {}
  }
  throw "WINDOW_NOT_FOUND"
}
function Get-ElementValue($Element) {
  try { $pattern=$null; if ($Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) { return $pattern.Current.Value } } catch {}
  try { $pattern=$null; if ($Element.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern,[ref]$pattern)) { return $pattern.DocumentRange.GetText(4000) } } catch {}
  return $null
}
function Get-ElementSummary($Element,[string]$Ref) {
  $c=$Element.Current
  return [ordered]@{ref=$Ref;name=$c.Name;controlType=$c.ControlType.ProgrammaticName;automationId=$c.AutomationId;className=$c.ClassName;enabled=$c.IsEnabled;offscreen=$c.IsOffscreen;value=(Get-ElementValue $Element)}
}
function Get-WindowList {
  $items=@(); $root=[System.Windows.Automation.AutomationElement]::RootElement
  foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)) {
    try { $c=$window.Current; if ($c.NativeWindowHandle -gt 0 -and -not [string]::IsNullOrWhiteSpace($c.Name)) { $items += [ordered]@{handle=[string]$c.NativeWindowHandle;title=$c.Name;processId=$c.ProcessId;className=$c.ClassName} } } catch {}
  }
  return ,$items
}
function Get-WindowSnapshot([string]$Handle) {
  $window=Get-WindowElement $Handle; $script:ElementRefs=@{}; $items=@(); $index=0
  $queue=New-Object System.Collections.Queue; $queue.Enqueue(@($window,0)); $walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
  while ($queue.Count -gt 0 -and $items.Count -lt 180) {
    $entry=$queue.Dequeue(); $element=$entry[0]; $depth=[int]$entry[1]; $index++
    $ref=("w"+$Handle+"e"+$index); $script:ElementRefs[$ref]=$element
    try { $items += (Get-ElementSummary $element $ref) } catch {}
    if ($depth -ge 5) { continue }
    try { $child=$walker.GetFirstChild($element) } catch { $child=$null }; $count=0
    while ($null -ne $child -and $count -lt 80 -and $items.Count -lt 180) {
      $queue.Enqueue(@($child,$depth+1)); $count++
      try { $child=$walker.GetNextSibling($child) } catch { $child=$null }
    }
  }
  return [ordered]@{handle=$Handle;title=$window.Current.Name;elements=$items}
}
function Get-ReferencedElement([string]$Ref) {
  if ([string]::IsNullOrWhiteSpace($Ref) -or -not $script:ElementRefs.ContainsKey($Ref)) { throw "ELEMENT_REF_EXPIRED: take a fresh windows_snapshot" }
  return $script:ElementRefs[$Ref]
}
function Invoke-WindowCommand($Request) {
  $commandArgs=$Request.arguments
  switch ($Request.tool) {
    "windows_list_windows" { return @{windows=(Get-WindowList)} }
    "windows_snapshot" {
      $handle=[string]$commandArgs.handle
      if ([string]::IsNullOrWhiteSpace($handle)) { $wins=Get-WindowList; if ($wins.Count -eq 0) { throw "NO_WINDOWS_FOUND" }; $handle=[string]$wins[0].handle }
      return (Get-WindowSnapshot $handle)
    }
    "windows_focus" {
      $window=$null
      if (-not [string]::IsNullOrWhiteSpace([string]$commandArgs.handle)) { $window=Get-WindowElement ([string]$commandArgs.handle) }
      elseif (-not [string]::IsNullOrWhiteSpace([string]$commandArgs.title)) {
        $all=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)
        foreach ($candidate in $all) { try { if ($candidate.Current.Name -like ("*"+[string]$commandArgs.title+"*")) { $window=$candidate; break } } catch {} }
      }
      if ($null -eq $window) { throw "WINDOW_NOT_FOUND" }
      $window.SetFocus(); $hwnd=[IntPtr]([int]$window.Current.NativeWindowHandle)
      if ($hwnd -ne [IntPtr]::Zero) { [void][MAWindowNative]::SetForegroundWindow($hwnd) }
      return @{focused=$true;handle=[string]$window.Current.NativeWindowHandle;title=$window.Current.Name}
    }
    "windows_click" {
      $element=Get-ReferencedElement ([string]$commandArgs.ref); $pattern=$null
      if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)) { $pattern.Invoke() }
      elseif ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$pattern)) { $pattern.Select() }
      elseif ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) { $pattern.Toggle() }
      else { throw "ELEMENT_HAS_NO_INVOKE_SELECTION_OR_TOGGLE_PATTERN" }
      return @{clicked=$true;ref=[string]$commandArgs.ref}
    }
    "windows_get_text" { $element=Get-ReferencedElement ([string]$commandArgs.ref); return @{ref=[string]$commandArgs.ref;text=(Get-ElementValue $element);name=$element.Current.Name} }
    "windows_fill" {
      $element=Get-ReferencedElement ([string]$commandArgs.ref); $pattern=$null
      if (-not $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) { throw "ELEMENT_HAS_NO_VALUE_PATTERN" }
      if ($pattern.Current.IsReadOnly) { throw "ELEMENT_VALUE_IS_READ_ONLY" }
      $pattern.SetValue([string]$commandArgs.value); return @{filled=$true;ref=[string]$commandArgs.ref}
    }
    "windows_type" {
      $element=Get-ReferencedElement ([string]$commandArgs.ref); $element.SetFocus(); $pattern=$null
      if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) {
        if ($pattern.Current.IsReadOnly) { throw "ELEMENT_VALUE_IS_READ_ONLY" }
        $pattern.SetValue([string]$pattern.Current.Value+[string]$commandArgs.text)
      } else {
        $text=[string]$commandArgs.text
        $escaped=$text.Replace("{","{{").Replace("}","}}").Replace("+","{+}").Replace("^","{^}").Replace("%","{%}").Replace("~","{~}").Replace("(","{(}").Replace(")","{)}")
        [System.Windows.Forms.SendKeys]::SendWait($escaped)
      }
      return @{typed=$true;ref=[string]$commandArgs.ref;length=([string]$commandArgs.text).Length}
    }
    default { throw "UNSUPPORTED_WINDOWS_AUTOMATION_TOOL" }
  }
}
while ($null -ne ($line=[Console]::ReadLine())) {
  try { $request=$line|ConvertFrom-Json -ErrorAction Stop; $result=Invoke-WindowCommand $request; $response=@{ok=$true;result=$result} }
  catch { $message=($_.Exception.Message -replace '[\x00-\x1F\x7F]',' ').Trim(); $response=@{ok=$false;error=$message} }
  [Console]::Out.WriteLine(($response|ConvertTo-Json -Depth 12 -Compress)); [Console]::Out.Flush()
}
