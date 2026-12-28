// Prueba de la migración 20261228120000_storage_y_privacidad.sql con PGlite, sobre una base con datos.
// Uso: node scripts/test-seguridad.mjs [ref de git de partida, p. ej. b8d4942]   (sin ref: el esquema de esta copia)
import { PGlite } from '@electric-sql/pglite';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const ref = process.argv[2];
const file = (p) => fs.readFileSync(new URL(p, root), 'utf8').replace(/\r\n/g, '\n');
const base = (p) => (ref ? execFileSync('git', ['show', `${ref}:${p}`], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }) : file(p));
const migration = file('supabase/migrations/20261228120000_storage_y_privacidad.sql');
const db = new PGlite();
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✖'} ${msg}`); if (!cond) failures++; };

await db.exec(`
  create role anon nologin; create role authenticated nologin; create schema auth;
  grant usage on schema auth, public to anon, authenticated;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant execute on function auth.uid() to anon, authenticated;
  create schema storage; grant usage on schema storage to anon, authenticated;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid,
                                created_at timestamptz default now(), unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant select, insert, delete on storage.objects to anon, authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant execute on function storage.foldername(text) to anon, authenticated;`);
await db.exec(base('supabase/schema.sql'));
await db.exec(base('supabase/migrations/20261215160000_mesas.sql'));
await db.exec(base('supabase/migrations/20261215180000_mesas_carta_y_cobros.sql').replace(/create extension if not exists pg_cron;[\s\S]*?\$job\$\);/, ''));
await db.exec(base('supabase/migrations/20261215183000_mesas_editar_precios.sql'));
await db.exec(base('supabase/migrations/20261215190000_dealer_marketplace.sql'));

const id = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const [ADMIN, ANA, BEA, ORG, DUE] = [1, 2, 3, 4, 5].map(id);
const uuid = () => crypto.randomUUID();
await db.exec(`insert into auth.users values ('${ADMIN}','{"alias":"Admin"}'),('${ANA}','{"alias":"Ana Muñoz"}'),('${BEA}','{"alias":"Bea"}'),('${ORG}','{"alias":"Orga"}'),('${DUE}','{"alias":"Dueño"}');
  update public.profiles set is_admin = true where id = '${ADMIN}';
  update public.profiles set is_organizer = true where id = '${ORG}';
  update public.workshops set owner_id = '${DUE}' where id = 'cda-sport-service';
  insert into public.routes (season_id, title, date, points, checkin_opens, checkin_closes)
    values (1, 'Ruta de prueba', current_date, 0, now() - interval '1 hour', now() + interval '5 hour');`);
const ROUTE = (await db.query(`select id from public.routes where title = 'Ruta de prueba'`)).rows[0].id;

/** Como un usuario de la web: rol, identidad y RLS. */
const as = (user, sql, params = []) => db.transaction(async (tx) => {
  await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? '']);
  return tx.query(sql, params);
});
const call = async (user, expr, params = []) => (await as(user, `select ${expr} as r`, params)).rows[0].r;
const upload = (user, bucket, name) => as(user, 'insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)', [bucket, name, user]).then(() => true, () => false);
/** Lo mismo que hace Supabase Storage al borrar: DELETE … RETURNING con el usuario. Devuelve cuántos ha borrado. */
const remove = async (user, bucket, names) => (await as(user, 'delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [bucket, names])).rows.length;
const photo = async (user, bucket = 'garage', base = `${user}/${uuid()}`) => {
  for (const s of [640, 1400]) if (!(await upload(user, bucket, `${base}-${s}.webp`))) return null;
  return base;
};
const both = (b) => [`${b}-640.webp`, `${b}-1400.webp`];
const img = (b, p = 'u') => ({ src: `${p}/${b}`, w: 100, h: 80, color: 'rgb(1,2,3)' });
const save = (user, carId, photos, model = 'Celica') => call(user, 'public.save_my_car($1, $2)', [carId, JSON.stringify({ brand: 'Toyota', model, photos })]);
const queued = async (carId) => (await call(ADMIN, 'public.admin_queue()')).items.find((c) => c.id === carId);

// ------------------------------------------------ Datos de antes de la migración
const oldPhoto = await photo(ANA);
if (ref) ok(oldPhoto && (await remove(ANA, 'garage', both(oldPhoto))) === 0, 'ANTES: borrar una foto propia no borra nada y no da error (el fallo existe)');
const car = (await save(ANA, null, [img(oldPhoto)])).id;
if (ref) await call(ADMIN, `public.admin_decide('${car}', true)`);
else await call(ADMIN, 'public.admin_decide($1, true, null, $2)', [car, (await queued(car)).updated_at]);
await db.exec(`
  alter table public.profiles drop constraint alias_format;
  alter table public.profiles add constraint alias_format check (alias ~ '^[A-Za-z0-9Ã±Ã¡Ã©ñ._ -]{3,24}$') not valid;
  create policy "reseÃ±as: subir a mi carpeta" on storage.objects for insert to authenticated with check (bucket_id = 'reviews');
  create policy "reseÃ±as: borrar de mi carpeta" on storage.objects for delete to authenticated using (bucket_id = 'reviews');`);
const snapshot = async () => (await db.query(`select (select count(*) from public.profiles) p, (select count(*) from public.user_cars) c, (select count(*) from public.routes) r,
  (select count(*) from public.workshops) w, (select count(*) from storage.objects) o, (select md5(string_agg(t::text, '' order by id)) from public.user_cars t) h`)).rows[0];
const before = JSON.stringify(await snapshot());

// ------------------------------------------------ Se para sin tocar nada si algo no cuadra
const policies = async () => (await db.query(`select policyname, cmd from pg_policies where schemaname = 'storage' order by 1`)).rows;
await db.exec(`alter table public.profiles drop constraint alias_format; update public.profiles set alias = 'Bea#1' where id = '${BEA}'`);
let error = await db.exec(migration).then(() => null, (e) => e.message);
await db.exec('rollback');
ok(/Bea#1/.test(error ?? '') && (await policies()).some((p) => p.policyname.startsWith('reseÃ')), 'con un apodo que no cumple, se para, dice cuál es y no cambia nada');
await db.exec(`update public.profiles set alias = 'Bea' where id = '${BEA}'`);
error = await db.exec(migration.replaceAll('ñ', 'Ã±')).then(() => null, (e) => e.message);
await db.exec('rollback');
ok(/tildes rotas/.test(error ?? ''), 'pegado con las tildes rotas, se para');

if (ref) {
  const live = (await db.query(`select pg_get_functiondef('public.delete_my_car(uuid)'::regprocedure) d`)).rows[0].d;
  await db.exec(live.replace('begin', 'begin\n  -- cambio hecho a mano en Supabase'));
  error = await db.exec(migration).then(() => null, (e) => e.message);
  await db.exec('rollback');
  const kept = (await db.query(`select prosrc from pg_proc where proname = 'delete_my_car'`)).rows[0].prosrc;
  ok(/repositorio: delete_my_car\./.test(error ?? '') && kept.includes('a mano'), 'si una función se ha cambiado en Supabase, se para y no la pisa');
  // Como están en Supabase: con otro sangrado (eso no es un cambio) y my_checkin_token con la tilde rota
  await db.exec(live.replace(/\n/g, '\n      '));
  const token = (await db.query(`select pg_get_functiondef('public.my_checkin_token()'::regprocedure) d`)).rows[0].d;
  await db.exec(token.replace('sesión', 'sesiÃ³n'));
}

await db.exec(migration);
await db.exec(migration);
const broken = (await db.query(`select string_agg(proname, ', ') n from pg_proc where pronamespace = 'public'::regnamespace and position(chr(195) in prosrc) > 0`)).rows[0].n;
ok(broken === null && /^TS1\./.test((await call(ANA, 'public.my_checkin_token()')).token), 'ninguna función con las tildes rotas, y el QR de asistencia sigue funcionando');
ok(JSON.stringify(await snapshot()) === before, 'la migración se aplica dos veces y no toca ni una fila ni un archivo');

// ------------------------------------------------ 5. Apodos y políticas
const now = await policies();
ok(now.length === 4 && !now.some((p) => p.policyname.includes('Ã')), `políticas de almacenamiento: ${now.map((p) => `${p.cmd} «${p.policyname}»`).join(', ')}`);
const alias = (a) => db.query('update public.profiles set alias = $1 where id = $2', [a, BEA]).then(() => true, () => false);
ok((await alias('Ñoño_Güé 1.0-x')) && !(await alias('ab')) && !(await alias('mal<b>')) && !(await alias('x'.repeat(25))) && (await alias('Bea')), 'formato de apodos: tildes y eñes sí; símbolos, cortos y largos no');

// ------------------------------------------------ 1. Reclamos privados
const claim = await photo(ANA, 'claims');
const sees = async (user, bucket) => (await as(user, 'select name from storage.objects where bucket_id = $1', [bucket])).rows.length;
ok(claim && !(await db.query(`select public from storage.buckets where id = 'claims'`)).rows[0].public, 'claims es privado y los miembros pueden seguir subiendo');
ok((await sees(ADMIN, 'claims')) === 2 && (await sees(ANA, 'claims')) === 0 && (await sees(ORG, 'claims')) === 0 && (await sees(null, 'claims')) === 0, 'fotos de reclamos: solo las lee un admin (ni su dueña, ni un organizador, ni un anónimo)');

// ------------------------------------------------ 3. Borrado de verdad y rutas que no se reutilizan
const loose = await photo(ANA);
ok((await remove(BEA, 'garage', both(loose))) === 0, 'nadie borra las fotos de otro');
ok((await remove(ANA, 'garage', both(loose))) === 2, 'borrar una foto propia que no se usa borra los dos archivos');
ok(await photo(ANA, 'garage', loose), 'una ruta que nunca se envió a revisión se puede volver a subir');
ok((await remove(ANA, 'garage', both(oldPhoto))) === 0, 'una foto publicada no se puede borrar mientras se usa');
const p2 = await photo(ANA);
await save(ANA, car, [img(p2)]);
ok((await remove(ANA, 'garage', both(p2))) === 0, 'ni una que está pendiente de revisión');
let seen = (await queued(car)).updated_at;
let r = await call(ADMIN, 'public.admin_decide($1, true, null, $2)', [car, seen]);
ok(r.ok && JSON.stringify(r.removed) === JSON.stringify([`u/${oldPhoto}`]), 'al aprobar una versión nueva se devuelven las fotos que ya no salen');
ok((await remove(ADMIN, 'garage', both(oldPhoto))) === 2, 'y el admin las borra del almacenamiento');
ok(!(await upload(ANA, 'garage', `${oldPhoto}-1400.webp`)), 'la ruta de una foto ya aprobada (anterior a la migración) no se puede reutilizar');
await call(ANA, 'public.set_profile($1)', [JSON.stringify({ avatar: img(p2) })]);
r = await call(ANA, `public.delete_my_car('${car}')`);
ok(r.ok && r.photos.length === 1 && (await remove(ANA, 'garage', both(p2))) === 0, 'al borrar el coche, la foto que sigue de avatar se conserva');
await call(ANA, 'public.set_profile($1)', [JSON.stringify({ avatar: null })]);
ok((await remove(ANA, 'garage', both(p2))) === 2 && !(await photo(ANA, 'garage', p2)), 'al dejar de usarla se borra, y su ruta queda bloqueada');
const ad = await photo(ANA);
r = await call(ANA, 'public.ts_dealer_api($1, $2)', ['save', JSON.stringify({ car: { category: 'Piezas', brand: 'BBS', model: 'RS', city: 'Almería', fuel: '-', gear: 'Usada', contact: '600000000', kind: 'Particular', price: '100', description: '', business: '', photos: [`u/${ad}`] } })]);
ok(r.ok && (await remove(ANA, 'garage', both(ad))) === 0, 'la foto de un anuncio del Dealer no se borra mientras el anuncio exista');

// ------------------------------------------------ 4. Límites y permisos de subida
ok(!(await upload(ANA, 'garage', `${BEA}/${uuid()}-640.webp`)) && !(await upload(ANA, 'garage', `${ANA}/hola.webp`)) && !(await upload(ANA, 'garage', `${ANA}/x/${uuid()}-640.webp`))
  && !(await upload(null, 'garage', `${ANA}/${uuid()}-640.webp`)) && !(await upload(ANA, 'otro', `${ANA}/${uuid()}-640.webp`)), 'solo mi carpeta, con el nombre que genera la web y en los almacenes conocidos');
ok(!(await photo(ANA, 'workshops')) && !(await photo(ORG, 'workshops')) && (await photo(DUE, 'workshops')) && (await photo(ADMIN, 'workshops')), 'workshops: solo el propietario verificado y los admins');
ok(!(await photo(ANA, 'rewards')) && (await photo(ADMIN, 'rewards')), 'rewards: solo admins');
ok((await upload(ANA, 'reviews', `${ANA}/${uuid()}.mp4`)) && !(await upload(ANA, 'garage', `${ANA}/${uuid()}.mp4`)), 'vídeos: solo en reseñas');
const fill = async (user, bucket, n, name, days = 0) => db.query(`insert into storage.objects (bucket_id, name, owner, created_at)
  select $1, format($2, gen_random_uuid()), $3, now() - make_interval(days => $5) from generate_series(1, $4::int)`, [bucket, `${user}/${name}`, user, n, days]);
for (const l of (await db.query('select * from ts_storage.limits order by bucket')).rows) {
  await db.query('delete from storage.objects where bucket_id = $1', [l.bucket]);
  const user = l.bucket === 'rewards' ? ADMIN : l.bucket === 'workshops' ? DUE : BEA;
  const one = () => upload(user, l.bucket, `${user}/${uuid()}-640.webp`);
  await fill(user, l.bucket, l.max_day - 1, '%s-640.webp');
  const last = await one(), over = await one();
  await db.query('delete from storage.objects where bucket_id = $1', [l.bucket]);
  await fill(user, l.bucket, l.max_files - 1, '%s-640.webp', 3);
  ok(last && !over && (await one()) && !(await one()), `${l.bucket}: hasta ${l.max_day} archivos al día y ${l.max_files} en total`);
}
await db.exec(`delete from storage.objects`);
await fill(BEA, 'reviews', 6, '%s.mp4', 3);
ok(!(await upload(BEA, 'reviews', `${BEA}/${uuid()}.mp4`)) && (await photo(BEA, 'reviews')), 'reviews: 6 vídeos como máximo (las fotos siguen)');
const denied = async (sql) => as(ANA, sql).then(() => false, () => true);
ok((await denied('select * from ts_storage.locked')) && (await denied('update ts_storage.limits set max_files = 99999')), 'nadie lee las rutas bloqueadas ni cambia los límites');

// ------------------------------------------------ 6. Aprobar solo lo que se ha visto
const c2 = (await save(BEA, null, [], 'Supra')).id;
seen = (await queued(c2)).updated_at;
ok(!(await call(ADMIN, 'public.admin_decide($1, true)', [c2])).ok, 'sin decir qué versión se ha visto no se aprueba');
await new Promise((f) => setTimeout(f, 5));
await save(BEA, c2, [], 'Supra con matrícula visible');
r = await call(ADMIN, 'public.admin_decide($1, true, null, $2)', [c2, seen]);
ok(!r.ok && r.changed && (await db.query('select published from public.user_cars where id = $1', [c2])).rows[0].published === null, 'si el dueño lo cambia mientras se revisa, no se aprueba');
ok(!(await call(BEA, 'public.admin_decide($1, true, null, $2)', [c2, (await queued(c2)).updated_at])).ok, 'quien no es admin no aprueba');
ok((await call(ADMIN, 'public.admin_decide($1, true, null, $2)', [c2, (await queued(c2)).updated_at])).ok, 'con la versión actual sí');

// ------------------------------------------------ 7. Perfiles privados
await db.exec(`update public.profiles set is_public = false where id = '${BEA}';
  insert into public.route_signups (route_id, user_id, car_text, note) values ('${ROUTE}', '${ANA}', 'Celica', 'hola'), ('${ROUTE}', '${BEA}', 'Supra secreto', 'nota')`);
const people = async (user) => (await call(user, 'public.route_people($1)', [ROUTE])).people;
let list = await people(ANA);
const ghost = list.find((x) => x.hidden);
ok(list.length === 2 && ghost && ['alias', 'avatar', 'car', 'title', 'frame', 'note'].every((k) => ghost[k] === null) && !/Bea|secreto/.test(JSON.stringify(list)), 'un perfil privado cuenta, pero sin apodo, foto, coche ni nada que lo identifique');
ok((await people(BEA)).some((x) => x.is_me && x.alias === 'Bea' && x.car === 'Supra secreto') && (await people(ORG)).some((x) => x.alias === 'Bea') && (await people(ADMIN)).some((x) => x.alias === 'Bea'), 'la propia persona, los organizadores y los admins sí lo ven');

// ------------------------------------------------ 8. Citas
const book = async (booking) => (await call(DUE, 'public.owner_update_workshop($1, $2)', ['cda-sport-service', JSON.stringify({ booking })])).ok;
ok((await book('Pide cita por WhatsApp: 9:00-14:00')) && (await book('Reserva en https://www.taller.es/cita?a=1')) && (await book('')), 'cita: texto normal y enlaces https, sí');
const bad = ['http://taller.es', 'javascript:alert(1)', 'https://ok.es y http://malo.es', 'www.taller.es', 'ftp://x.es', 'DATA:text/html,x'];
ok((await Promise.all(bad.map(book))).every((x) => !x), `cita: rechaza ${bad.join(' · ')}`);

// ------------------------------------------------ 2. Mesas
const mesa = (user, op, code = '', payload = {}) => call(user, 'public.ts_mesa($1, $2, $3)', [op, code, JSON.stringify(payload)]);
await db.query(`insert into public.ts_tables (code, host, label) values ('ABCDEF0123', $1, 'Bar')`, [ORG]);
await db.query(`insert into public.ts_seats values ('ABCDEF0123', $1, 1)`, [ORG]);
const listed = async (user) => (await mesa(user, 'list')).tables[0];
ok((await listed(ANA)).code === null && (await listed(ANA)).label === 'Bar' && (await listed(ORG)).code === 'ABCDEF0123' && (await listed(ADMIN)).code === 'ABCDEF0123', 'mesas: el código solo le sale al responsable y a los admins');
ok(!(await mesa(ANA, 'join', 'ABCDEF9999')).ok && (await mesa(ANA, 'join', ' abcdef0123 ')).ok && (await listed(ANA)).code === 'ABCDEF0123', 'escribiendo el código se entra, y ya sentado lo ves');

console.log(failures ? `\n${failures} prueba(s) fallida(s)` : '\nTodo correcto');
process.exit(failures ? 1 : 0);
