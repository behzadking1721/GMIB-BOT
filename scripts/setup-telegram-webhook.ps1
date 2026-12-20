$ErrorActionPreference = 'Stop'
$secure = Read-Host 'Enter GMIB_INTERNAL_SECRET (input hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $headers = @{ 'x-gmib-internal-secret' = $plain }
  $result = Invoke-RestMethod -Uri 'https://zzrznydgswimtahvqzuw.supabase.co/functions/v1/telegram-setup' -Method Post -Headers $headers -ContentType 'application/json' -Body '{}'
  $result | ConvertTo-Json -Compress
}
catch {
  if ($_.Exception.Response) { Write-Output ('HTTP_ERROR: ' + [int]$_.Exception.Response.StatusCode) }
  else { Write-Output ('ERROR: ' + $_.Exception.Message) }
  exit 1
}
finally {
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  $plain = $null
  $headers = $null
  $secure.Dispose()
}
