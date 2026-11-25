Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]6293700)
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
"count=$($all.Count)"
foreach ($e in $all) {
  $n = $e.Current.Name
  $r = $e.Current.BoundingRectangle
  $ct = $e.Current.ControlType.ProgrammaticName
  if ($n -and $r.Width -gt 0) {
    "{0} | {1} | x={2} y={3} w={4} h={5}" -f $ct, $n, [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height
  }
}
