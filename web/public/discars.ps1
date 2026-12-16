# Discars - solo escribe el juego reconocido en un archivo local temporal.
$games = @{
 'VALORANT-Win64-Shipping'='VALORANT'
 'cs2'='Counter-Strike 2'
 'Overwatch'='Overwatch 2'
 'FortniteClient-Win64-Shipping'='Fortnite'
 'League of Legends'='League of Legends'
 'RocketLeague'='Rocket League'
 'Minecraft.Windows'='Minecraft'
 'acs'='Assetto Corsa'
 'AC2-Win64-Shipping'='Assetto Corsa Competizione'
 'ForzaHorizon5'='Forza Horizon 5'
 'GTA5'='Grand Theft Auto V'
 'GTA5_Enhanced'='Grand Theft Auto V'
 'GenshinImpact'='Genshin Impact'
}
$file=Join-Path ([Environment]::GetFolderPath('Desktop')) 'discars-live.json'
if(Test-Path -LiteralPath $file){Write-Warning 'Ya existe discars-live.json. Cierra la otra sesion o mueve el archivo.';Read-Host;exit}
Write-Host "Selecciona $file en Discars. Ctrl+C para terminar."
try {
 while($true){
  $game=''
  foreach($p in Get-Process -ErrorAction SilentlyContinue){
   if($games.ContainsKey($p.ProcessName)){$game=$games[$p.ProcessName];break}
   if($p.ProcessName -eq 'javaw' -and $p.MainWindowTitle -like 'Minecraft*'){$game='Minecraft';break}
  }
  @{game=$game;at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()} | ConvertTo-Json -Compress | Set-Content -LiteralPath $file -Encoding ASCII
  Start-Sleep -Seconds 4
 }
} finally {Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue}
