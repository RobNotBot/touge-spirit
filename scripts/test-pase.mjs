// Prueba del esquema del pase (supabase/schema.sql) con PGlite, imitando lo que Supabase pone debajo.
// Uso: npm run test:pase
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';

const schema = fs.readFileSync(process.argv[2] || new URL("../supabase/schema.sql", import.meta.url), "utf8");
const db = new PGlite();
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✖'} ${msg}`); if (!cond) failures++; };

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant execute on function auth.uid() to anon, authenticated;
  -- Lo mínimo de Supabase Storage para probar las reglas de las fotos
  create schema storage;
  grant usage on schema storage to anon, authenticated;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
  alter table storage.objects enable row level security;
  grant select, insert, delete on storage.objects to anon, authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant execute on function storage.foldername(text) to anon, authenticated;
`);
await db.exec(schema);
await db.exec(schema); // se puede ejecutar dos veces
ok(true, 'el esquema se ejecuta (y se puede repetir)');

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';
const D = '44444444-4444-4444-4444-444444444444';
await db.exec(`
  insert into auth.users values ('${A}', '{"alias":"Ghosty"}'), ('${B}', '{"alias":"Rob"}'), ('${C}', '{}'), ('${D}', '{"alias":"Zeddexx"}');
  insert into public.routes (season_id, title, date, points, code, checkin_opens, checkin_closes) values
    (1, 'Ruta Alboloduy', current_date, 100, 'TOUGE7', now() - interval '1 hour', now() + interval '5 hour'),
    (1, 'Quedada Navidad', current_date, 50, 'NAVI25', now() - interval '1 hour', now() + interval '5 hour'),
    (1, 'Ruta pasada', current_date - 30, 100, 'VIEJA1', now() - interval '40 day', now() - interval '29 day');
`);
const aliases = (await db.query('select alias from public.profiles order by alias')).rows.map((r) => r.alias);
ok(aliases.includes('Ghosty') && aliases.includes('Rob') && aliases.some((a) => a.startsWith('piloto-')), `perfiles creados al registrarse: ${aliases.join(', ')}`);

// Ejecuta como un usuario de la web (rol + auth.uid()) dentro de una transacción.
async function as(user, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? '']);
    return tx.query(sql, params);
  });
}
async function fails(user, sql, params = []) {
  try { await as(user, sql, params); return false; } catch { return true; }
}
const checkIn = async (user, code) => (await as(user, 'select public.check_in($1) as r', [code])).rows[0].r;

// --- Seguridad
ok(await fails(null, 'select code from public.routes'), 'anónimo NO puede leer el código de las rutas');
ok(await fails(A, 'select code from public.routes'), 'usuario NO puede leer el código de las rutas');
ok((await as(null, 'select title from public.routes')).rows.length === 3, 'anónimo SÍ ve título y fecha de las rutas');
ok(await fails(A, `insert into public.checkins (user_id, route_id) select '${A}', id from public.routes limit 1`), 'usuario NO puede insertar check-ins a mano');
ok(await fails(A, `update public.profiles set is_admin = true where id = '${A}'`), 'usuario NO puede hacerse admin');
await as(A, `update public.profiles set alias = 'Ghosty' where id = '${B}'`);
ok((await db.query(`select alias from public.profiles where id = '${B}'`)).rows[0].alias === 'Rob', 'usuario NO puede cambiar el apodo de otro');
ok(await fails(A, `update public.profiles set alias = 'rob' where id = '${A}'`), 'apodo duplicado (sin distinguir mayúsculas) rechazado');
ok((await as(A, 'select * from public.profiles')).rows.length === 1, 'cada usuario solo ve su propio perfil');
ok(await fails(null, `select public.check_in('TOUGE7')`), 'anónimo NO puede hacer check-in');
ok(await fails(null, 'select public.my_pass()'), 'anónimo NO puede pedir "mi pase"');

// --- Check-in
let r = await checkIn(A, ' touge7 ');
ok(r.ok && r.points === 100 && r.total === 100, `check-in correcto (minúsculas y espacios): ${JSON.stringify(r)}`);
r = await checkIn(A, 'TOUGE7');
ok(!r.ok && /ya estaba/.test(r.error), `repetir ruta: ${r.error}`);
r = await checkIn(A, 'VIEJA1');
ok(!r.ok && /fuera de plazo/.test(r.error), `código de ruta cerrada: ${r.error}`);
r = await checkIn(A, 'NAVI25');
ok(r.ok && r.total === 150, `segunda ruta suma: total ${r.total}`);
r = await checkIn(B, 'TOUGE7');
ok(r.ok && r.total === 100, 'otro usuario hace check-in en la misma ruta');
ok((await as(B, 'select * from public.checkins')).rows.length === 1, 'cada usuario solo ve sus check-ins');

// --- Límite de intentos
for (let i = 0; i < 9; i++) await checkIn(C, 'MAL' + i); // + 1 fallo previo = 10
const attempts = (await db.query(`select count(*)::int n from public.checkin_attempts where user_id = '${C}'`)).rows[0].n;
r = await checkIn(C, 'TOUGE7');
ok(attempts === 9 && r.ok, `9 fallos guardados (${attempts}); con 9 fallos un código bueno aún entra`);
await checkIn(C, 'MAL9');
r = await checkIn(C, 'NAVI25');
ok(!r.ok && /Demasiados/.test(r.error), `tras 10 fallos se bloquea aunque el código sea bueno: ${r.error}`);

// --- Ranking y mi pase
let lb = (await as(null, 'select * from public.leaderboard(10)')).rows;
ok(lb.length === 3 && lb[0].alias === 'Ghosty' && lb[0].points === 150 && lb[1].alias === 'Rob', `ranking: ${lb.map((x) => `${x.alias} ${x.points}`).join(' · ')}`);
await as(B, `update public.profiles set is_public = false where id = '${B}'`);
lb = (await as(null, 'select * from public.leaderboard(10)')).rows;
ok(lb.length === 2 && !lb.some((x) => x.alias === 'Rob'), 'quien se oculta desaparece del ranking público');
lb = (await as(B, 'select * from public.leaderboard(10)')).rows;
ok(lb.some((x) => x.alias === 'Rob' && x.is_me), 'pero se sigue viendo a sí mismo, marcado como "yo"');
const mine = (await as(A, 'select public.my_pass() as p')).rows[0].p;
ok(mine.points === 150 && mine.routes.length === 2, `mi pase: ${mine.points} puntos, ${mine.routes.length} rutas`);
const empty = (await as(D, 'select public.my_pass() as p')).rows[0].p;
ok(empty.points === 0 && Array.isArray(empty.routes) && empty.routes.length === 0, 'mi pase sin rutas: 0 puntos y lista vacía');
ok((await as(null, `select public.alias_available('ghosty') a`)).rows[0].a === false, 'alias_available detecta apodos cogidos');
ok((await as(null, `select public.alias_available('Gabi') a`)).rows[0].a === true, 'alias_available deja apodos libres');

// --- Reseñas de talleres
const save = async (user, args) => (await as(user, 'select public.save_review($1, $2, $3, $4, $5, $6) as r', args)).rows[0].r;
const count = async () => (await db.query('select count(*)::int n from public.reviews')).rows[0].n;
const X = 'Texto suficientemente largo para valer.';
const good = ['cda-sport-service', '  Toyota   Celica T23 ', 'suspension', 5, 'Me montaron las BC Racing y quedó perfecto de altura.', '2026-11-15'];
ok(await fails(null, `select public.save_review('cda-sport-service', 'Civic', 'otro', 5, '${X}')`), 'anónimo NO puede escribir reseñas');
ok(await fails(A, `insert into public.reviews (workshop_id, user_id, car, service, rating, body) values ('cda-sport-service', '${A}', 'Celica', 'otro', 5, '${X}')`), 'usuario NO puede insertar reseñas a mano');
ok(await fails(null, 'select * from public.reviews'), 'nadie lee la tabla de reseñas directamente');
r = await save(A, good);
ok(r.ok && r.created, `reseña creada: ${JSON.stringify(r)}`);
const rev = (await db.query('select car, visited_on::text v from public.reviews')).rows[0];
ok(rev.car === 'Toyota Celica T23' && rev.v === '2026-11-01', `coche limpio y mes de visita: ${rev.car} · ${rev.v}`);
r = await save(A, [good[0], good[1], 'escape', 4, 'Segunda opinión editada, sigue todo muy bien.', null]);
ok(r.ok && !r.created && (await count()) === 1, 'la segunda vez edita la suya, no duplica');
for (const [args, re, what] of [
  [['no-existe', 'Civic', 'otro', 5, X, null], /no admite/, 'taller inexistente'],
  [[good[0], 'C', 'otro', 5, X, null], /coche/, 'coche demasiado corto'],
  [[good[0], 'Civic', 'carreras', 5, X, null], /servicio/, 'servicio desconocido'],
  [[good[0], 'Civic', 'otro', 6, X, null], /nota/, 'nota fuera de rango'],
  [[good[0], 'Civic', 'otro', 5, 'corto', null], /20 caracteres/, 'texto demasiado corto'],
  [[good[0], 'Civic', 'otro', 5, X, '2999-01-01'], /fecha/, 'visita en el futuro'],
]) {
  r = await save(B, args);
  ok(!r.ok && re.test(r.error), `rechaza ${what}: ${r.error}`);
}
await save(B, ['talleres-a-padilla', 'Hyundai i20 N', 'mantenimiento', 3, 'Cambio de aceite rápido, algo caro para lo que es.', null]);
let list = (await as(null, 'select * from public.workshop_reviews()')).rows;
ok(list.length === 2 && list.every((x) => x.is_mine === false) && list.some((x) => x.alias === 'Ghosty'), `anónimo ve las reseñas con apodo: ${list.map((x) => x.alias).join(', ')}`);
ok(!('user_id' in list[0]), 'las reseñas no exponen el id del usuario');
await db.exec(`update public.reviews set is_hidden = true where user_id = '${B}'`);
ok((await as(null, 'select * from public.workshop_reviews()')).rows.length === 1, 'una reseña oculta desaparece para el público');
list = (await as(B, 'select * from public.workshop_reviews()')).rows;
ok(list.some((x) => x.is_mine && x.is_hidden), 'pero su autor la sigue viendo, marcada como oculta');
await save(B, ['talleres-a-padilla', 'Hyundai i20 N', 'mantenimiento', 5, 'La edito para intentar que vuelva a salir.', null]);
ok((await db.query(`select is_hidden from public.reviews where user_id = '${B}'`)).rows[0].is_hidden, 'editarla NO la vuelve a hacer visible');
r = (await as(B, `select public.delete_review('cda-sport-service') as r`)).rows[0].r;
ok(!r.ok && (await count()) === 2, 'NO puede borrar la reseña de otro');
r = (await as(A, `select public.delete_review('cda-sport-service') as r`)).rows[0].r;
ok(r.ok && (await count()) === 1, 'borra la suya');

// --- Mi garaje
const saveCar = async (user, id, car) => (await as(user, 'select public.save_my_car($1, $2) as r', [id, JSON.stringify(car)])).rows[0].r;
const pub = async (user = null) => (await as(user, 'select public.garage_public() as c')).rows.map((x) => x.c);
const photo = (user, n = 1) => ({ src: `u/${user}/0000000${n}-aaaa-bbbb-cccc-000000000000`, w: 1400, h: 933, color: 'rgb(20,20,20)' });
const celica = { brand: ' Toyota ', model: 'Celica  T23', year: '1999', engine: '1.8 VVT-i', cv: 143, mods: 'BC Racing\nEscape Duramás', instagram: '@ghostcelica_', catalog_id: 'toyota-celica-18-vvt-i-2000', photos: [photo(A)] };
ok(await fails(null, `select public.save_my_car(null, '{}'::jsonb)`), 'anónimo NO puede añadir coches');
ok(await fails(A, `insert into public.user_cars (user_id, brand, model) values ('${A}', 'Toyota', 'Celica')`), 'usuario NO puede escribir en user_cars a mano');
ok(await fails(A, 'select * from public.user_cars'), 'nadie lee la tabla de coches directamente');
r = await saveCar(A, null, celica);
ok(r.ok && r.id, `coche añadido: ${JSON.stringify(r)}`);
const celicaId = r.id;
let mineCars = (await as(A, 'select public.my_cars() as m')).rows[0].m;
ok(mineCars.length === 1 && mineCars[0].status === 'pendiente' && mineCars[0].brand === 'Toyota' && mineCars[0].model === 'Celica T23' && mineCars[0].instagram === 'ghostcelica_', 'queda pendiente y con los datos limpios');
ok((await pub()).length === 0, 'un coche pendiente NO sale en El Garaje público');
ok((await as(B, 'select public.my_cars() as m')).rows[0].m.length === 0, 'cada uno solo ve sus coches');
for (const [car, re, what] of [
  [{ ...celica }, /foto/, 'foto en la carpeta de otro'],
  [{ ...celica, photos: [{ ...photo(A), src: 'https://malo.example/x' }] }, /foto/, 'foto con URL externa'],
  [{ ...celica, photos: [{ src: 'img/garage/toyota-celica-t23-ghosty-30604d08', w: 640, h: 624, color: 'rgb(8,8,8)' }] }, /foto/, 'foto estática sin reclamar el coche'],
  [{ ...celica, photos: Array.from({ length: 7 }, (_, i) => photo(A, i)) }, /6 fotos/, 'más de 6 fotos'],
  [{ ...celica, brand: '' }, /marca/, 'sin marca'],
  [{ ...celica, year: '3000' }, /año/, 'año imposible'],
  [{ ...celica, cv: 'mucho' }, /números/, 'potencia que no es un número'],
  [{ ...celica, instagram: 'no vale!' }, /Instagram/, 'Instagram no válido'],
]) {
  r = await saveCar(B, null, car);
  ok(!r.ok && re.test(r.error), `rechaza ${what}: ${r.error}`);
}
r = await saveCar(B, celicaId, { ...celica, photos: [] });
ok(!r.ok && /No encontramos/.test(r.error), 'NO puede editar el coche de otro');
ok(!(await as(A, `select public.admin_decide('${celicaId}', true) as r`)).rows[0].r.ok, 'quien no es admin NO puede aprobar');
ok(!(await as(A, 'select public.admin_queue() as r')).rows[0].r.ok, 'quien no es admin NO ve la cola de revisión');
await db.exec(`update public.profiles set is_admin = true where id = '${D}'`);
let queue = (await as(D, 'select public.admin_queue() as r')).rows[0].r;
ok(queue.ok && queue.items.length === 1 && queue.items[0].alias === 'Ghosty', 'el admin ve el coche pendiente con el apodo del dueño');
r = (await as(D, `select public.admin_decide('${celicaId}', false, '') as r`)).rows[0].r;
ok(!r.ok && /motivo/.test(r.error), 'rechazar exige un motivo');
r = (await as(D, `select public.admin_decide('${celicaId}', true) as r`)).rows[0].r;
let pubList = await pub();
ok(r.ok && pubList.length === 1 && pubList[0].owner === 'Ghosty' && pubList[0].model === 'Celica T23' && pubList[0].joined, `aprobado y público: ${pubList[0]?.brand} ${pubList[0]?.model} de ${pubList[0]?.owner}`);
ok(!('user_id' in pubList[0]) && !('admin_note' in pubList[0]), 'lo público no expone el id del usuario ni notas');
r = await saveCar(A, celicaId, { ...celica, model: 'Celica T23 TS', mods: '' });
pubList = await pub();
ok(r.ok && pubList[0].model === 'Celica T23' && (await as(A, 'select public.my_cars() as m')).rows[0].m[0].status === 'pendiente', 'al editarlo vuelve a revisión, pero sigue saliendo la versión aprobada');
r = (await as(D, `select public.admin_decide('${celicaId}', false, 'Se ve la matrícula en la 2ª foto') as r`)).rows[0].r;
mineCars = (await as(A, 'select public.my_cars() as m')).rows[0].m;
ok(r.ok && mineCars[0].status === 'rechazado' && /matrícula/.test(mineCars[0].admin_note) && (await pub())[0].model === 'Celica T23', 'el dueño ve el motivo del rechazo; la versión aprobada sigue publicada');
// Reclamar un coche de El Garaje
const claim = { brand: 'Hyundai', model: 'i20 N', claim_car_id: 'hyundai-i20-n-rob', photos: [{ src: 'img/garage/hyundai-i20-n-rob-1234abcd', w: 640, h: 480, color: 'rgb(1,2,3)' }] };
r = await saveCar(B, null, claim);
ok(r.ok, 'reclamar un coche del garaje (con sus fotos actuales)');
r = await saveCar(C, null, claim);
ok(!r.ok && /reclamado/.test(r.error), `otra cuenta NO puede reclamar el mismo coche: ${r.error}`);
const bCar = (await as(B, 'select public.my_cars() as m')).rows[0].m[0];
await saveCar(B, bCar.id, { ...claim, claim_car_id: 'otro-coche-xx' });
ok((await as(B, 'select public.my_cars() as m')).rows[0].m[0].claim_car_id === 'hyundai-i20-n-rob', 'al editar NO se puede cambiar qué coche se reclama');
for (let i = 0; i < 4; i++) await saveCar(C, null, { brand: 'Mazda', model: `MX-5 ${i}` });
r = await saveCar(C, null, { brand: 'Mazda', model: 'MX-5 extra' });
ok(r.ok, 'cinco coches por cuenta');
r = await saveCar(C, null, { brand: 'Mazda', model: 'MX-5 sexto' });
ok(!r.ok && /5 vehículos/.test(r.error), 'el sexto no');
// Retirar y borrar
await as(D, `select public.admin_set_hidden('${celicaId}', true)`);
ok((await pub()).length === 0, 'un admin puede retirar un coche de El Garaje');
r = (await as(B, `select public.delete_my_car('${celicaId}') as r`)).rows[0].r;
ok(!r.ok, 'NO se puede borrar el coche de otro');
r = (await as(A, `select public.delete_my_car('${celicaId}') as r`)).rows[0].r;
ok(r.ok && Array.isArray(r.photos), 'el dueño borra su coche y recibe sus fotos para limpiarlas');
// Fotos en el almacenamiento
const up = (user, name) => as(user, `insert into storage.objects (bucket_id, name, owner) values ('garage', $1, $2)`, [name, user]);
ok(!(await fails(A, `insert into storage.objects (bucket_id, name, owner) values ('garage', '${A}/x-640.webp', '${A}')`)), 'subir fotos a su propia carpeta');
ok(await fails(A, `insert into storage.objects (bucket_id, name, owner) values ('garage', '${B}/x-640.webp', '${A}')`), 'NO a la carpeta de otro');
ok(await fails(null, `insert into storage.objects (bucket_id, name) values ('garage', 'x/x-640.webp')`), 'anónimo NO sube fotos');
await as(B, `delete from storage.objects where name = '${A}/x-640.webp'`);
ok((await db.query(`select count(*)::int n from storage.objects where name = '${A}/x-640.webp'`)).rows[0].n === 1, 'NO puede borrar fotos de otro');
void up;
ok((await db.query(`select public, allowed_mime_types from storage.buckets where id = 'garage'`)).rows[0]?.public === true, 'bucket "garage" creado (público, WebP o JPEG)');

// --- Temporada nueva: los puntos empiezan de cero
await db.exec(`update public.seasons set is_active = false; insert into public.seasons (name, is_active) values ('Temporada 2', true);`);
lb = (await as(null, 'select * from public.leaderboard(10)')).rows;
ok(lb.length === 0, 'al activar una temporada nueva, el ranking empieza de cero');

console.log(failures ? `\n${failures} prueba(s) fallida(s)` : '\nTodo correcto');
process.exit(failures ? 1 : 0);
