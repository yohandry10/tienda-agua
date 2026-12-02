import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const user = '00000000-0000-4000-9000-000000000901';
const product = '00000000-0000-4000-9000-000000000911';
const duplicate = '00000000-0000-4000-9000-000000000921';
const args = ['-XAtq', '-h', '127.0.0.1', '-p', '55478', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', '-'];

function sql(query) {
  return new Promise((resolve, reject) => {
    const process = spawn('psql', args);
    let out = '', err = '';
    process.on('error', reject);
    process.stdout.on('data', chunk => { out += chunk; });
    process.stderr.on('data', chunk => { err += chunk; });
    process.on('close', code => resolve({ code, out: out.trim().split('\n').map(line => line.trim()), err }));
    process.stdin.end(query);
  });
}

const role = "set role authenticated; set request.jwt.claim.sub = '" + user + "';";
const sale = '{"day":"2001-02-06","time":"10:00","channel":"phone","items":[{"product_id":"' + product + '","quantity":1,"unit_cents":1000}]}';
const payload = '{"day":"2001-02-06","channel":"phone","mode":"target","orders":5,"jugs":7,"amount_cents":5000}';

const setup = await sql(`
  insert into auth.users values ('${user}', 'qa-concurrency@example.invalid');
  insert into public.profiles values ('${user}', 'QA simultáneo', 'admin', true);
  insert into public.products(id,name,price_cents,is_jug) values ('${product}','QA concurrencia',1000,true);
`);
assert.equal(setup.code, 0, setup.err);
try {
  const write = `select public.change_ledger('${duplicate}','sale','${sale}');`;
  const [a, b] = await Promise.all([sql(role + 'begin;' + write + 'select pg_sleep(1);commit;'), sql(role + write)]);
  assert.equal(a.code, 0, a.err);
  assert.equal(b.code, 0, b.err);
  assert.equal(a.out[0], b.out[0], 'Los dos clientes deben recibir la misma venta');
  const count = await sql("select count(*) from public.sales where day='2001-02-06' and created_by='" + user + "'");
  assert.deepEqual(count.out, ['1']);
  const create = await sql(role + `select public.change_ledger(gen_random_uuid(),'summary','${payload}');
    select updated_at from public.ledger where day='2001-02-06' and kind='summary';`);
  assert.equal(create.code, 0, create.err);
  const [id, version] = create.out;
  const update = amount => role + `select public.change_ledger(gen_random_uuid(),'summary',
    '${payload}'::jsonb || jsonb_build_object('id','${id}','version','${version}','amount_cents',${amount}));`;
  const outcomes = await Promise.all([sql(update(5100)), sql(update(5200))]);
  assert.equal(outcomes.filter(item => item.code === 0).length, 1);
  assert.match(outcomes.find(item => item.code !== 0).err, /El resumen cambió/);
  assert.equal((await sql("select count(*) from public.daily_sales_adjustments where day='2001-02-06' and created_by='" + user + "'")).out[0], '1');
  console.log('Dos conexiones PostgreSQL: un solo registro al repetir un envío y una sola corrección simultánea.');
} finally {
  const cleanup = await sql(`begin;
    delete from sales_private.requests where actor='${user}';
    delete from public.audit_logs where actor='${user}';
    delete from public.sale_items where sale_id in (select id from public.sales where created_by='${user}');
    delete from public.sales where created_by='${user}';
    delete from public.daily_sales_adjustments where created_by='${user}';
    delete from public.products where id='${product}';
    delete from public.profiles where id='${user}';
    delete from auth.users where id='${user}';
    commit;`);
  assert.equal(cleanup.code, 0, cleanup.err);
}
