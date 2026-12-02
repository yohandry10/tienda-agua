param(
  [string]$BackupFile = 'evidencias/respaldo-inicial.dpapi'
)

$ErrorActionPreference = 'Stop'
$secure = ConvertTo-SecureString (Get-Content -LiteralPath $BackupFile -Raw)
$buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $snapshot = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer).Trim()
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
}

if ($snapshot -notmatch '^[A-Za-z0-9+/]+=*$') { throw 'Respaldo inválido' }
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($snapshot)) | ConvertFrom-Json
$database = 'vaiyo_restore_' + (Get-Date -Format 'yyyyMMddHHmmss') + '_' + (Get-Random -Maximum 10000)
$connection = @('-h', '127.0.0.1', '-p', '55478', '-U', 'postgres')
createdb @connection $database
if ($LASTEXITCODE -ne 0) { throw 'No se creó la base local de verificación' }
$psql = $connection + @('-X', '-d', $database, '-v', 'ON_ERROR_STOP=1')
$newLine = [Environment]::NewLine

$bootstrap = @'
create schema auth;
create table auth.users(id uuid primary key, email text unique);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated;
'@
$accounts = foreach ($account in $data.accounts) {
    $address = $account.email.Replace("'","''")
    "insert into auth.users values (gen_random_uuid(),'$address');"
}
($bootstrap + $newLine + ($accounts -join $newLine)) | & psql @psql -q
if ($LASTEXITCODE -ne 0) { throw 'No se pudieron recrear localmente las identidades' }

Get-ChildItem -LiteralPath supabase/migrations -Filter '*.sql' | Sort-Object Name | ForEach-Object {
    & psql @psql -q -f $_.FullName
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo aplicar una migración' }
}

$restore = Get-Content -LiteralPath supabase/backup/restore.sql -Raw
("\set backup " + $snapshot + $newLine + $restore) | & psql @psql -q
if ($LASTEXITCODE -ne 0) { throw 'Falló la restauración del respaldo' }
$snapshot = $null

$summary = @'
select jsonb_build_object('profiles',(select count(*) from public.profiles),
  'products',(select count(*) from public.products),
  'sales',(select count(*) from public.sales),
  'items',(select count(*) from public.sale_items),
  'summaries',(select count(*) from public.daily_sales_adjustments),
  'audit',(select count(*) from public.audit_logs),
  'requests',(select count(*) from sales_private.requests));
'@
$actual = $summary | & psql @psql -Atq | ConvertFrom-Json
foreach ($name in 'profiles','products','sales','items','summaries','audit','requests') {
    if ($actual.$name -ne @($data.$name).Count) { throw "Conteo diferente en $name" }
}
$actual | ConvertTo-Json -Compress
Write-Output "Restauración comprobada en $database."
