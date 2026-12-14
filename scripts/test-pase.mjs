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
  insert into public.routes (season_id, title, date, points, checkin_opens, checkin_closes) values
    (1, 'Ruta Alboloduy', current_date, 100, now() - interval '1 hour', now() + interval '5 hour'),
    (1, 'Quedada Navidad', current_date, 50, now() - interval '1 hour', now() + interval '5 hour'),
    (1, 'Ruta pasada', current_date - 30, 100, now() - interval '40 day', now() - interval '29 day');
`);
const routeId = async (title) => (await db.query('select id from public.routes where title = $1', [title])).rows[0].id;
const R1 = await routeId('Ruta Alboloduy');
const R2 = await routeId('Quedada Navidad');
const R3 = await routeId('Ruta pasada');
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
const token = async (user) => (await as(user, 'select public.my_checkin_token() as t')).rows[0].t.token;
const validate = async (user, route, tok, alias = null) =>
  (await as(user, 'select public.organizer_checkin($1, $2, $3) as r', [route, tok, alias])).rows[0].r;

// --- Seguridad
ok((await as(null, 'select title from public.routes')).rows.length === 3, 'anónimo SÍ ve título y fecha de las rutas');
ok(await fails(A, `insert into public.checkins (user_id, route_id) select '${A}', id from public.routes limit 1`), 'usuario NO puede insertar check-ins a mano');
ok(await fails(A, `update public.profiles set is_admin = true where id = '${A}'`), 'usuario NO puede hacerse admin');
ok(await fails(A, `update public.profiles set is_organizer = true where id = '${A}'`), 'usuario NO puede hacerse organizador');
await as(A, `update public.profiles set alias = 'Ghosty' where id = '${B}'`);
ok((await db.query(`select alias from public.profiles where id = '${B}'`)).rows[0].alias === 'Rob', 'usuario NO puede cambiar el apodo de otro');
ok(await fails(A, `update public.profiles set alias = 'rob' where id = '${A}'`), 'apodo duplicado (sin distinguir mayúsculas) rechazado');
ok((await as(A, 'select * from public.profiles')).rows.length === 1, 'cada usuario solo ve su propio perfil');
ok(await fails(null, 'select public.my_pass()'), 'anónimo NO puede pedir "mi pase"');
ok(await fails(null, 'select public.my_checkin_token()'), 'anónimo NO tiene QR');
ok(await fails(A, 'select * from private.secrets'), 'nadie puede leer el secreto de los QR');
ok(await fails(A, `select private.sign('x')`), 'nadie puede firmar QR desde la web');

// --- QR personal y validación por un organizador
await db.exec(`update public.profiles set is_organizer = true where id = '${C}'`);
const tA = await token(A);
ok(/^TS1\.[0-9a-f-]{36}\.\d+\.[0-9a-f]{24}$/.test(tA), `QR personal firmado: ${tA.slice(0, 20)}…`);
let r = await validate(B, R1, tA);
ok(!r.ok && /organizadores/.test(r.error), 'un miembro normal NO puede validar asistencias');
r = await validate(C, R1, tA);
ok(r.ok && r.alias === 'Ghosty' && r.points === 100 && !r.already, `el organizador escanea el QR de Ghosty: +${r.points}`);
r = await validate(C, R1, tA);
ok(r.ok && r.already, 'escanearlo otra vez no suma dos veces');
ok((await db.query(`select validated_by from public.checkins where user_id = '${A}' and route_id = '${R1}'`)).rows[0].validated_by === C, 'queda guardado qué organizador lo validó');
r = await validate(C, R3, tA);
ok(!r.ok && /cerrado/.test(r.error), `ruta cerrada: ${r.error}`);
r = await validate(C, R1, tA.replace(/.$/, (c) => (c === '0' ? '1' : '0')));
ok(!r.ok && /no válido/.test(r.error), 'QR con la firma tocada: rechazado');
r = await validate(C, R1, `TS1.${B}.${tA.split('.')[2]}.${tA.split('.')[3]}`);
ok(!r.ok && /no válido/.test(r.error), 'usar la firma de otro para otra persona: rechazado');
const oldWin = Math.floor(Date.now() / 30000) - 5;
const oldSig = (await db.query(`select private.sign($1) s`, [`${A}.${oldWin}`])).rows[0].s;
r = await validate(C, R2, `TS1.${A}.${oldWin}.${oldSig}`);
ok(!r.ok && /caducado/.test(r.error), 'una captura de hace más de 1-2 minutos: caducada');
r = await validate(C, R2, 'hola');
ok(!r.ok && /no es de un pase/.test(r.error), 'un QR cualquiera: rechazado');
r = await validate(C, R2, await token(A));
ok(r.ok && !r.already, 'segunda ruta de Ghosty validada');
r = await validate(C, R1, null, ' rob ');
ok(r.ok && r.alias === 'Rob', 'sin móvil: el organizador lo marca por su apodo');
r = await validate(C, R1, null, 'nadie-asi');
ok(!r.ok && /Ninguna|ninguna/.test(r.error), 'apodo que no existe: error');
const cAlias = (await db.query(`select alias from public.profiles where id = '${C}'`)).rows[0].alias;
r = await validate(C, R1, await token(C));
ok(r.ok && r.alias === cAlias, 'el organizador también puede validarse a sí mismo');
ok((await as(B, 'select * from public.checkins')).rows.length === 1, 'cada usuario solo ve sus check-ins');
let att = (await as(C, 'select public.route_attendance($1) as r', [R1])).rows[0].r;
ok(att.ok && att.items.length === 3 && att.items.every((x) => x.by === cAlias), `lista de asistencia de la ruta: ${att.items.map((x) => x.alias).join(', ')}`);
ok(!(await as(B, 'select public.route_attendance($1) as r', [R1])).rows[0].r.ok, 'la lista de asistencia es solo para organizadores');
r = (await as(C, 'select public.organizer_undo($1, $2) as r', [R1, 'Rob'])).rows[0].r;
att = (await as(C, 'select public.route_attendance($1) as r', [R1])).rows[0].r;
ok(r.ok && att.items.length === 2, 'el organizador puede quitar una asistencia validada por error');
await validate(C, R1, null, 'Rob');
ok(JSON.stringify((await as(C, `select public.organizer_find('gho') as r`)).rows[0].r) === '["Ghosty"]', 'buscar miembros por apodo (organizadores)');
ok(JSON.stringify((await as(B, `select public.organizer_find('gho') as r`)).rows[0].r) === '[]', 'un miembro normal no puede buscar la lista de miembros');

// --- Ranking y perfil (experiencia: 100 XP por actividad y por nivel)
let lb = (await as(null, 'select * from public.leaderboard(10)')).rows;
ok(lb.length === 3 && lb[0].alias === 'Ghosty' && lb[0].level === 2 && lb[0].xp === 200 && lb.some((x) => x.alias === 'Rob' && x.level === 1), `ranking por experiencia: ${lb.map((x) => `${x.alias} ${x.xp} XP nv${x.level}`).join(' · ')}`);
ok(lb[0].title === null, 'sin títulos reclamados, el ranking no muestra título');
await as(B, `select public.set_profile('{"is_public": false}'::jsonb)`);
lb = (await as(null, 'select * from public.leaderboard(10)')).rows;
ok(lb.length === 2 && !lb.some((x) => x.alias === 'Rob'), 'quien se oculta desaparece del ranking público');
lb = (await as(B, 'select * from public.leaderboard(10)')).rows;
ok(lb.some((x) => x.alias === 'Rob' && x.is_me), 'pero se sigue viendo a sí mismo, marcado como "yo"');
const prof = async (u) => (await as(u, 'select public.my_profile() as p')).rows[0].p;
let me = await prof(A);
ok(me.ok && me.level === 2 && me.xp === 200 && me.next_at === 300 && me.activities === 2 && me.history.length === 2, `mi perfil: ${me.xp} XP, nivel ${me.level}, siguiente a ${me.next_at} XP`);
ok(me.track.length === 25 && me.track[0].free.state === 'available' && me.track[2].free.state === 'locked', 'el pase muestra 25 niveles: los alcanzados, disponibles para reclamar');
ok(me.inventory.titles.length === 0 && me.title === null, 'sin reclamar no hay títulos en el perfil');
const empty = await prof(D);
ok(empty.level === 0 && empty.history.length === 0, 'perfil sin actividades: nivel 0');
ok(await fails(null, 'select public.my_profile()'), 'anónimo NO tiene perfil');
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
// Fotos y vídeos en reseñas
const saveM = async (user, media) => (await as(user, 'select public.save_review($1, $2, $3, $4, $5, $6, $7) as r',
  ['cda-sport-service', 'Toyota Celica', 'escape', 5, 'Escape nuevo montado en una mañana, perfecto.', null, JSON.stringify(media)])).rows[0].r;
const rPhoto = (user, n = 1) => ({ type: 'photo', src: `r/${user}/0000000${n}-aaaa-bbbb-cccc-000000000000`, w: 1400, h: 933, color: 'rgb(1,2,3)' });
const rVideo = (user, ext = 'mp4') => ({ type: 'video', src: `r/${user}/00000009-aaaa-bbbb-cccc-000000000000.${ext}` });
r = await saveM(A, [rPhoto(A, 1), rPhoto(A, 2), rVideo(A), { ...rPhoto(A, 3), extra: 'x' }]);
const revMedia = (await as(null, 'select media from public.workshop_reviews() where car = $1', ['Toyota Celica'])).rows[0]?.media;
ok(r.ok && revMedia?.length === 4 && revMedia[2].type === 'video' && !('extra' in revMedia[3]), `reseña con 3 fotos y 1 vídeo, en orden y limpia (${revMedia?.length})`);
for (const [media, what] of [
  [[rPhoto(B)], 'foto en la carpeta de otro'],
  [[{ ...rPhoto(A), src: 'https://malo.example/x' }], 'URL externa'],
  [[rVideo(A, 'exe')], 'vídeo con extensión rara'],
  [[rVideo(A), rVideo(A, 'webm')], 'dos vídeos'],
  [[1, 2, 3, 4, 5].map((n) => rPhoto(A, n)), 'cinco fotos'],
]) {
  r = await saveM(A, media);
  ok(!r.ok, `rechaza ${what}: ${r.error}`);
}
r = (await as(A, `select public.delete_review('cda-sport-service') as r`)).rows[0].r;
ok(r.ok && r.media?.length === 4, 'al borrar la reseña devuelve sus fotos y vídeo para limpiarlos');
ok(!(await fails(A, `insert into storage.objects (bucket_id, name, owner) values ('reviews', '${A}/v.mp4', '${A}')`)), 'subir vídeo de reseña a su carpeta');
ok(await fails(A, `insert into storage.objects (bucket_id, name, owner) values ('reviews', '${B}/v.mp4', '${A}')`), 'NO a la carpeta de otro');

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

// --- Temporadas (pase v2): XP, 25 niveles, sobrepase, reclamar recompensas, misiones y colaboradores
const info = (await as(null, 'select public.season_info() as i')).rows[0].i;
ok(info.season.name === 'Temporada 1' && info.season.levels === 25 && info.season.main_levels === 20 && info.season.starts_on === '2026-12-01' && info.season.ends_on === '2027-06-30',
  `temporada 1: ${info.season.starts_on} → ${info.season.ends_on}, ${info.season.main_levels} niveles + sobrepase hasta ${info.season.levels}`);
ok(info.levels.length === 25 && info.levels.every((l) => l.xp === 100) && info.levels[24].cum === 2500, '25 niveles de 100 XP (2.500 XP en total)');
ok(info.levels[4].premium.name === 'Ambientador' && info.levels[9].premium.name === 'Pegatina premium' && info.levels[14].premium.name === 'Llavero exclusivo'
  && info.levels[19].premium.name === 'Reconocimiento de temporada 1' && info.levels.filter((l) => l.premium).length === 4, 'premium en los niveles 5, 10, 15 y 20');
ok(info.levels.slice(20).every((l) => l.overpass && l.free.type === 'titulo' && !l.premium) && !info.levels[19].overpass, 'sobrepase: niveles 21-25, solo títulos');
ok(info.levels.filter((l) => l.free).length === 25 && info.levels[6].free.photo, '25 recompensas gratis; el sticker personalizado (nivel 7) pide foto');
ok(info.missions.length >= 7 && info.routes.length === 3 && info.routes.every((r) => r.xp === 100), `misiones (${info.missions.length}) y actividades con su XP`);
for (const t of ['season_passes', 'contributions', 'treasury', 'mission_grants', 'reward_claims', 'mission_claims', 'xp_adjustments'])
  ok(await fails(A, `select * from public.${t}`), `nadie lee ${t} directamente`);
const claimR = async (u, level, track = 'free', ph = null) => call0(u, 'public.claim_reward($1, $2, $3)', [level, track, ph ? JSON.stringify(ph) : null]);
const call0 = async (user, sql, params = []) => (await as(user, `select ${sql} as r`, params)).rows[0].r;
r = await claimR(A, 3);
ok(!r.ok && /llegado/.test(r.error), 'no se reclama un nivel que no has alcanzado');
r = await claimR(A, 2);
me = await prof(A);
ok(r.ok && r.digital && me.track[1].free.state === 'done' && JSON.stringify(me.inventory.titles) === '["Novato"]' && me.title === 'Novato', 'reclamar «Título: Novato» lo añade al perfil');
ok(!(await claimR(A, 2)).ok, 'no se reclama dos veces');
r = await claimR(A, 1);
me = await prof(A);
ok(r.ok && !r.digital && me.track[0].free.state === 'pending', 'una bolsita de chuches (objeto) queda pendiente de entrega');
let notes = (await as(D, 'select public.my_notifications() as n')).rows[0].n;
ok(notes.some((n) => /ha reclamado «Bolsita de chuches»/.test(n.text)), 'aviso a los admins para que la entreguen');
await as(A, `select public.set_profile('{"title": "Copiloto"}'::jsonb)`);
ok((await prof(A)).title === 'Novato', 'un título que no tienes no se puede mostrar');
me = await prof(A);
ok(me.streak.current === 2 && me.streak.best === 2, `racha: se perdió la ruta pasada y luego fue a 2 seguidas → actual ${me.streak.current}, mejor ${me.streak.best}`);
const mis = (code) => me.missions.find((m) => m.code === code);
ok(mis('veterano').progress === 2 && !mis('veterano').done && mis('veterano').state === 'locked', 'misión Veterano: 2/10, recompensa bloqueada');
await db.exec(`insert into public.mission_grants (mission_id, user_id, season_id) select id, '${A}', 1 from public.missions where code = 'lider'`);
me = await prof(A);
ok(mis('lider').done && mis('lider').state === 'available', 'misión especial (Líder) marcada por un organizador: recompensa disponible');
r = await call0(A, `public.claim_mission('lider')`);
me = await prof(A);
ok(r.ok && mis('lider').state === 'done' && me.inventory.badges.some((b) => b.name === 'Insignia Líder'), 'reclamar la misión añade la insignia al perfil');
ok(!(await call0(A, `public.claim_mission('veterano')`)).ok, 'una misión sin completar no se reclama');
// Actividad que no suma y media actividad (50 XP)
await db.exec(`insert into public.routes (season_id, title, kind, date, points, xp, counts, checkin_opens, checkin_closes) values
  (1, 'Charla mecánica', 'otro', current_date, 0, 0, false, now() - interval '1 hour', now() + interval '1 hour'),
  (1, 'Recogida solidaria', 'solidaria', current_date, 0, 50, true, now() - interval '1 hour', now() + interval '1 hour')`);
await validate(C, await routeId('Charla mecánica'), await token(A));
me = await prof(A);
ok(me.xp === 200 && me.history.length === 3, 'una actividad que no suma sale en el historial pero no da XP');
await validate(C, await routeId('Recogida solidaria'), await token(A));
me = await prof(A);
ok(me.xp === 250 && me.level === 2 && me.level_start === 200 && me.next_at === 300 && mis('solidario').done, 'media actividad (50 XP): 250 XP, a mitad del nivel 3; completa Solidario');
// Foto de perfil: por defecto la de su coche publicado
r = await saveCar(A, null, { brand: 'Toyota', model: 'Celica', photos: [photo(A, 7)] });
await as(D, `select public.admin_decide('${r.id}', true)`);
me = await prof(A);
ok(me.avatar?.src === photo(A, 7).src && !me.avatar_custom, 'la foto de perfil por defecto es la de su coche');
r = (await as(A, 'select public.set_profile($1) as r', [JSON.stringify({ avatar: photo(A, 8) })])).rows[0].r;
me = await prof(A);
ok(r.ok && me.avatar.src === photo(A, 8).src && me.avatar_custom, 'puede cambiarla por otra suya');
r = (await as(A, 'select public.set_profile($1) as r', [JSON.stringify({ avatar: photo(B, 1) })])).rows[0].r;
ok(!r.ok, 'NO puede poner una foto de la carpeta de otro');
await as(A, `select public.set_profile('{"avatar": null}'::jsonb)`);
ok((await prof(A)).avatar.src === photo(A, 7).src, 'y volver a la de su coche');
ok((await as(null, 'select avatar from public.leaderboard(10) where alias = $1', ['Ghosty'])).rows[0].avatar.src === photo(A, 7).src, 'la foto sale en el ranking');
// Más niveles: premium, foto obligatoria y marco
for (let i = 0; i < 5; i++) {
  await db.exec(`insert into public.routes (season_id, title, kind, date, points, checkin_opens, checkin_closes) values
    (1, 'Extra ${i}', 'quedada', current_date, 0, now() - interval '1 hour', now() + interval '1 hour')`);
  await validate(C, await routeId(`Extra ${i}`), await token(A));
}
me = await prof(A);
ok(me.level === 7 && me.track[4].premium.state === 'locked', `nivel ${me.level} sin premium: la recompensa premium del 5 sigue bloqueada`);
ok(!(await claimR(A, 5, 'premium')).ok, 'no se reclama premium sin pase premium');
await db.exec(`insert into public.season_passes (user_id, season_id, amount, method) values ('${A}', 1, 35, 'bizum')`);
me = await prof(A);
ok(me.premium && me.track[4].premium.state === 'available', 'con premium (aunque llegue tarde): el ambientador del nivel 5 se puede reclamar');
r = await claimR(A, 5, 'premium');
ok(r.ok && (await prof(A)).track[4].premium.state === 'pending', 'reclamado: pendiente de entrega');
r = await claimR(A, 7);
ok(!r.ok && /foto/.test(r.error), 'el sticker personalizado exige adjuntar una foto');
const cPhoto = { src: `c/${A}/0000000c-aaaa-bbbb-cccc-000000000000`, w: 1400, h: 933, color: 'rgb(1,2,3)' };
ok(!(await claimR(A, 7, 'free', { ...cPhoto, src: `c/${B}/0000000c-aaaa-bbbb-cccc-000000000000` })).ok, 'la foto tiene que ser suya');
ok((await claimR(A, 7, 'free', cPhoto)).ok, 'con su foto, reclamado');
await claimR(A, 6);
await as(A, `select public.set_profile('{"frame": "1:6:free"}'::jsonb)`);
me = await prof(A);
ok(me.frame === '1:6:free' && me.inventory.frames.length === 1, 'reclama el marco de perfil y lo usa');
await as(A, `select public.set_profile('{"frame": "1:16:free"}'::jsonb)`);
ok((await prof(A)).frame === null, 'no puede usar un marco que no tiene');
await as(A, `select public.set_profile('{"frame": "1:6:free"}'::jsonb)`);
// Colaboradores (acumulativo)
await db.exec(`insert into public.contributions (user_id, amount) values ('${A}', 15)`);
ok((await prof(A)).supporter.rank === 'SUPPORTER', '15 € → SUPPORTER');
await db.exec(`insert into public.contributions (user_id, amount) values ('${A}', 10)`);
me = await prof(A);
ok(me.supporter.rank === 'BOOSTER' && Number(me.supporter.total) === 25, '15 + 10 € → BOOSTER');
lb = (await as(null, 'select * from public.leaderboard(10)')).rows;
ok(lb[0].alias === 'Ghosty' && lb[0].supporter === 'BOOSTER' && lb[0].premium && lb[0].frame === '1:6:free' && lb[0].title === 'Novato', 'el ranking muestra premium, distintivo, marco y título');

// --- Panel de administración, tesorería y avisos
const call = call0;
ok(!(await call(B, `public.admin_members('')`)).ok, 'un miembro normal NO entra al panel de admin');
let mem = await call(D, `public.admin_members('gho')`);
ok(mem.ok && mem.items.length === 1 && mem.items[0].alias === 'Ghosty' && mem.items[0].premium && mem.items[0].xp === 750, 'el admin busca miembros y ve su XP y premium');
r = await call(D, `public.admin_save_activity($1)`, [JSON.stringify({ title: 'Exposición Mojácar', kind: 'exposicion', date: '2026-12-20', xp: 50, opens: '2026-12-20T09:00:00+01', closes: '2026-12-20T20:00:00+01' })]);
ok(r.ok && (await db.query(`select xp from public.routes where id = $1`, [r.id])).rows[0].xp === 50, 'el admin crea una actividad que da medio nivel (50 XP)');
r = await call(D, `public.admin_save_activity($1)`, [JSON.stringify({ title: 'Mal', kind: 'ruta', date: '2026-12-20', opens: '2026-12-20T20:00:00+01', closes: '2026-12-20T09:00:00+01' })]);
ok(!r.ok, `rechaza un check-in que cierra antes de abrir: ${r.error}`);
r = await call(D, `public.admin_delete_activity($1)`, [R1]);
ok(!r.ok && /asistentes/.test(r.error), 'NO se borra una actividad con asistentes');
ok((await call(C, 'public.admin_activities()')).ok, 'los organizadores ven la lista de actividades');
r = await call(D, `public.admin_add_xp('Ghosty', 50, 'Desafío especial: foto del mes')`);
ok(r.ok && r.xp === 800 && r.level === 8, `el admin suma XP (desafío especial): ${r.xp} XP, nivel ${r.level}`);
ok(!(await call(B, `public.admin_add_xp('Ghosty', 500)`)).ok, 'un miembro normal NO suma XP');
const det = await call(D, `public.admin_member('Ghosty')`);
ok(det.ok && det.adjustments.length === 1 && det.history.length >= 9 && det.track.length === 25, 'el admin ve el progreso detallado de un miembro');
r = await call(D, `public.admin_save_level($1)`, [JSON.stringify({ level: 5, xp: 150, free: { name: 'Insignia especial', type: 'insignia' }, premium: { name: 'Ambientador navideño', type: 'objeto' } })]);
let info2 = (await as(null, 'select public.season_info() as i')).rows[0].i;
ok(r.ok && info2.levels[4].premium.name === 'Ambientador navideño' && info2.levels[4].xp === 150 && info2.levels[24].cum === 2550, 'el admin cambia la recompensa y la XP de un nivel');
r = await call(D, `public.admin_save_level($1)`, [JSON.stringify({ level: 5, xp: 100, free: { name: 'X', type: 'raro' } })]);
ok(!r.ok, 'rechaza un tipo de recompensa desconocido');
await call(D, `public.admin_save_level($1)`, [JSON.stringify({ level: 5, xp: 100, free: { name: 'Insignia especial', type: 'insignia' }, premium: { name: 'Ambientador', type: 'objeto' } })]);
r = await call(D, `public.admin_save_mission($1)`, [JSON.stringify({ code: 'fotografo', title: 'Fotógrafo', description: 'Sube 3 fotos de una ruta al grupo.', kind: 'manual', target: 3, reward: 'Insignia Fotógrafo' })]);
ok(r.ok, 'el admin crea una misión manual');
await call(D, `public.admin_grant_mission('fotografo', 'Rob', 2)`);
r = await call(D, `public.admin_grant_mission('fotografo', 'Rob', 1)`);
ok(r.ok && r.progress === 3, 'y suma progreso hasta completarla (3/3)');
notes = (await as(B, 'select public.my_notifications() as n')).rows[0].n;
ok(notes.some((n) => /Fotógrafo/.test(n.text)), 'aviso en la web: «¡Misión completada!»');
r = await call(D, `public.admin_set_premium('Rob', true, 35, 'bizum')`);
ok(r.ok && (await prof(B)).premium, 'el admin activa el premium de Rob (pagado por Bizum)');
r = await call(D, `public.admin_add_contribution('Rob', 40, 'efectivo')`);
ok(r.ok && r.rank === 'BEATER', 'aportación de 40 € → BEATER');
await call(D, `public.admin_add_contribution(null, 5, 'bizum', 'anónima')`);
await call(D, `public.admin_treasury_add('gasto', 30, 'Pegatinas temporada 1', 'merchandising')`);
ok(!(await call(null, 'public.treasury_summary()').catch(() => ({ ok: false }))).ok, 'la tesorería NO es visible sin cuenta');
const tre = await call(B, 'public.treasury_summary()');
ok(tre.ok && Number(tre.balance) === 25 + 40 + 5 + 35 + 35 - 30 && Number(tre.gifts) === 30, `tesorería para miembros: saldo ${tre.balance} €, regalos y merch ${tre.gifts} €`);
ok(!JSON.stringify(tre.movements).includes('Rob') && !JSON.stringify(tre.movements).includes('Ghosty'), 'los movimientos no dicen quién aporta');
let rw = await call(D, 'public.admin_rewards()');
const pend = rw.items.filter((x) => x.alias === 'Ghosty' && !x.delivered_at);
ok(rw.ok && pend.length === 3 && pend.some((x) => x.text === 'Sticker personalizado' && x.photo?.src === cPhoto.src), 'el admin ve lo pendiente de entregar (con la foto del sticker)');
r = await call(D, `public.admin_deliver('nivel', 'Ghosty', 1, '5:premium')`);
me = await prof(A);
ok(r.ok && me.track[4].premium.state === 'done', 'marcar entregado → «Reclamada y entregada»');
notes = (await as(A, 'select public.my_notifications() as n')).rows[0].n;
ok(notes.some((n) => /Recompensa entregada/.test(n.text)), 'aviso al miembro cuando se le entrega');
rw = await call(D, 'public.admin_rewards()');
ok(rw.items.some((x) => x.delivered_at && x.delivered_by === 'Zeddexx'), 'historial: queda quién la entregó');
ok(notes.some((n) => /publicado en El Garaje/.test(n.text)), 'aviso al dueño cuando se aprueba su coche');
await as(A, 'select public.read_notifications()');
ok((await as(A, 'select public.my_notifications() as n')).rows[0].n.every((n) => n.read), 'marcar avisos como leídos');
// Fin de temporada: se cierra la progresión, se conserva lo digital
await db.exec(`update public.seasons set ends_on = current_date - 1 where name = 'Temporada 1'`);
ok(!(await validate(C, await routeId('Extra 0'), await token(B))).ok, 'temporada terminada: ya no se valida experiencia');
ok(!(await call(D, `public.admin_add_xp('Rob', 100)`)).ok, 'ni se suma XP a mano');
me = await prof(A);
ok(me.season_over && me.inventory.titles.includes('Novato') && me.frame === '1:6:free', 'pero se conservan títulos, insignias y marcos');
await db.exec(`update public.seasons set ends_on = '2027-06-30' where name = 'Temporada 1'`);
r = await call(D, `public.admin_new_season('Temporada 2', '2027-07-01', '2027-12-31', false)`);
ok(r.ok && (await db.query('select count(*)::int n from public.season_levels where season_id = $1', [r.id])).rows[0].n === 25, 'nueva temporada con los 25 niveles copiados (sin activarla aún)');
r = await call(D, `public.admin_update_season(1, 'Temporada 1', '2026-12-01', '2027-06-30', 20)`);
ok(r.ok, 'el admin puede cambiar nombre y fechas de una temporada');

// --- Talleres: ficha, propietarios, respuestas y votos
let ws = await call(null, 'public.workshops_public()');
ok(ws.length === 2 && ws[1].whatsapp === '34661545312' && ws.every((w) => !w.verified), 'fichas públicas de los talleres con sus datos de serie');
ok(!('owner_id' in ws[0]), 'la ficha no expone quién es el propietario');
r = await call(B, `public.claim_workshop('cda-sport-service', 'corto')`);
ok(!r.ok, 'reclamar exige explicar quién eres');
r = await call(B, `public.claim_workshop('cda-sport-service', 'Soy el dueño de CDA, podéis llamarme al taller para comprobarlo.')`);
ok(r.ok, 'Rob pide la propiedad de CDA Sport Service');
ok(!(await call(B, `public.claim_workshop('cda-sport-service', 'Otra vez la misma solicitud pendiente.')`)).ok, 'no puede duplicar la solicitud');
ok((await call(B, 'public.workshops_public()')).find((w) => w.id === 'cda-sport-service').claim_pending, 've que su solicitud está pendiente');
r = await call(B, `public.owner_update_workshop('cda-sport-service', '{"hours": "L-V 9-18"}'::jsonb)`);
ok(!r.ok, 'sin verificar NO puede editar la ficha');
let claims = await call(D, 'public.admin_workshop_claims()');
ok(claims.ok && claims.items.length === 1 && claims.items[0].alias === 'Rob', 'el admin ve la solicitud');
await call(D, `public.admin_decide_claim(${claims.items[0].id}, true)`);
ws = await call(B, 'public.workshops_public()');
ok(ws.find((w) => w.id === 'cda-sport-service').verified && ws.find((w) => w.id === 'cda-sport-service').is_mine, 'aprobada: «Propietario verificado»');
const wPhoto = { src: `w/${B}/0000000a-aaaa-bbbb-cccc-000000000000`, w: 1400, h: 933, color: 'rgb(1,2,3)' };
r = await call(B, `public.owner_update_workshop('cda-sport-service', $1)`, [JSON.stringify({ area: 'Huércal de Almería', hours: 'L-V 9:00-18:00', services: 'Mecánica, preparación', offer: '10 % para miembros de Touge Spirit', whatsapp: '34661545312', instagram: 'cda_sport_service', photos: [wPhoto] })]);
ws = await call(null, 'public.workshops_public()');
const cda = ws.find((w) => w.id === 'cda-sport-service');
ok(r.ok && cda.hours === 'L-V 9:00-18:00' && cda.offer.includes('10 %') && cda.photos.length === 1, 'el propietario edita horario, servicios, oferta y fotos');
r = await call(B, `public.owner_update_workshop('cda-sport-service', '{"photos": [{"src": "https://malo.example/x", "w": 1, "h": 1, "color": "rgb(1,1,1)"}]}'::jsonb)`);
ok(!r.ok, 'rechaza fotos que no son del almacenamiento de la web');
ok(!(await call(C, `public.owner_update_workshop('cda-sport-service', '{}'::jsonb)`)).ok, 'otro miembro NO puede editar el taller');
await save(A, ['cda-sport-service', 'Toyota Celica', 'escape', 5, 'Escape montado en una mañana, muy buen trabajo.', null]);
notes = (await as(B, 'select public.my_notifications() as n')).rows[0].n;
ok(notes.some((n) => /Nueva reseña de 5 estrellas/.test(n.text)), 'aviso al propietario cuando le llega una reseña');
const revId = (await db.query(`select id from public.reviews where workshop_id = 'cda-sport-service' and user_id = '${A}'`)).rows[0].id;
ok(!(await call(C, `public.owner_reply($1, 'Gracias!')`, [revId])).ok, 'solo el propietario responde');
r = await call(B, `public.owner_reply($1, '¡Gracias Ghosty, un placer!')`, [revId]);
let revs = (await as(null, 'select * from public.workshop_reviews() where id = $1', [revId])).rows;
ok(r.ok && revs[0].reply === '¡Gracias Ghosty, un placer!' && revs[0].avatar?.src, 'respuesta pública del taller (y la reseña lleva la foto del autor)');
notes = (await as(A, 'select public.my_notifications() as n')).rows[0].n;
ok(notes.some((n) => /ha respondido a tu reseña/.test(n.text)), 'aviso al autor cuando le responden');
ok(await fails(B, `update public.reviews set body = 'editada por el taller' where id = '${revId}'`), 'el propietario NO puede editar la reseña');
ok(!(await call(A, `public.vote_review($1)`, [revId])).ok, 'nadie vota su propia reseña');
await call(C, `public.vote_review($1)`, [revId]);
revs = (await as(C, 'select * from public.workshop_reviews() where id = $1', [revId])).rows;
ok(revs[0].helpful === 1 && revs[0].voted, 'votar «útil» (y se ve el recuento)');
await call(C, `public.vote_review($1)`, [revId]);
ok((await as(C, 'select helpful from public.workshop_reviews() where id = $1', [revId])).rows[0].helpful === 0, 'votar otra vez lo quita');
await call(D, `public.admin_hide_review($1, true)`, [revId]);
ok((await as(null, 'select * from public.workshop_reviews() where id = $1', [revId])).rows.length === 0, 'el admin puede ocultar una reseña');
ok((await as(D, 'select is_hidden from public.workshop_reviews() where id = $1', [revId])).rows[0].is_hidden, 'y la sigue viendo para poder restaurarla');
ok(!(await fails(B, `insert into storage.objects (bucket_id, name, owner) values ('workshops', '${B}/x-640.webp', '${B}')`)), 'el propietario sube fotos a su carpeta');
r = await call(D, `public.admin_save_workshop('taller-nuevo', 'Taller Nuevo')`);
ok(r.ok && (await call(null, 'public.workshops_public()')).length === 3, 'el admin añade un negocio nuevo');

// --- Inscripciones a las actividades y convoyes
{
  r = await saveCar(A, null, { ...celica, photos: [photo(A, 8)] });
  ok(r.ok, 'crear coche para las pruebas de inscripción');
  const carA = r.id;
  r = await call(A, `public.route_signup($1, $2, null, '')`, [R1, carA]);
  ok(!r.ok && /garaje/.test(r.error), 'un coche pendiente no permite apuntarse a una ruta');
  ok((await call(D, 'public.admin_decide($1, true)', [carA])).ok, 'aprobar coche de Ghosty');
  ok((await call(D, 'public.admin_decide($1, true)', [bCar.id])).ok, 'aprobar coche reclamado por Rob');
  r = await call(null, `public.route_signup($1, null, 'Celica', '')`, [R1]).catch(() => ({ ok: false }));
  ok(!r?.ok, 'sin cuenta NO se puede apuntar');
  r = await call(A, `public.route_signup($1, $2, null, 'Llevo walkies')`, [R1, carA]);
  ok(r.ok && r.new && r.count === 1, `apuntarse a una actividad${carA ? ' con un coche de Mi garaje' : ''}`);
  r = await call(B, `public.route_signup($1, null, 'Civic EK9', '')`, [R1]);
  ok(!r.ok && /Mi garaje/.test(r.error), 'una ruta exige seleccionar un coche, incluso si se envía texto libre');
  r = await call(B, `public.route_signup($1, $2, null, '')`, [R1, carA]);
  ok(!r.ok && /garaje/.test(r.error), 'no se puede usar el coche aprobado de otro miembro');
  r = await call(B, `public.route_signup($1, $2, null, '')`, [R1, bCar.id]);
  ok(r.ok && r.count === 2, 'apuntarse con el coche reclamado y aprobado');
  r = await call(B, `public.route_signup($1, $2, null, 'Voy con copiloto')`, [R1, bCar.id]);
  ok(r.ok && !r.new && r.count === 2, 'volver a apuntarse solo cambia coche y nota');
  r = await call(A, `public.route_signup($1, null, 'x', '')`, [R3]);
  ok(!r.ok && /cerradas/.test(r.error), 'NO se puede apuntar a una actividad que ya ha pasado');
  r = await call(A, `public.route_signup($1, '00000000-0000-0000-0000-000000000000', null, '')`, [R1]);
  ok(!r.ok && /garaje/.test(r.error), 'NO se puede apuntar con un coche que no es suyo');
  ok(await fails(A, `insert into public.route_signups (route_id, user_id) values ('${R2}', '${A}')`), 'nadie escribe en las inscripciones a mano');
  ok(await fails(A, `select * from public.route_signups`), 'nadie lee las inscripciones directamente');

  let sum = await call(null, 'public.routes_signups()');
  let s1 = sum.find((x) => x.id === R1);
  ok(s1.count === 2 && s1.open && !s1.me && sum.find((x) => x.id === R3).open === false, 'sin cuenta se ve cuántos van (y qué inscripciones están abiertas)');
  ok(await fails(null, 'select public.route_people($1)', [R1]) || !(await call(null, 'public.route_people($1)', [R1])).ok, 'sin cuenta NO se ve quién va');
  let pp = await call(B, 'public.route_people($1)', [R1]);
  ok(pp.ok && pp.people.length === 2 && pp.people.some((x) => x.alias === 'Rob' && x.car === 'Hyundai i20 N' && x.is_me), 'los miembros ven apodo y coche de quien va');
  ok(pp.people.every((x) => x.note === null) && !pp.organizer, 'las notas solo las ven los organizadores');
  pp = await call(C, 'public.route_people($1)', [R1]);
  ok(pp.organizer && pp.people.some((x) => x.note === 'Voy con copiloto'), 'el organizador ve las notas');

  r = await call(A, `public.organizer_convoy($1, 'Rob', '1', true)`, [R1]);
  ok(!r.ok, 'un miembro NO puede organizar convoyes');
  r = await call(C, `public.organizer_convoy($1, 'Rob', '1', true)`, [R1]);
  ok(r.ok, 'el organizador mete a alguien en el convoy 1 como líder');
  r = await call(C, `public.organizer_convoy($1, 'Ghosty', '01', true)`, [R1]);
  pp = await call(B, 'public.route_people($1)', [R1]);
  ok(r.ok && pp.people.filter((x) => x.convoy === '1' && x.leader).length === 1 && pp.people.find((x) => x.alias === 'Ghosty').leader, 'un solo líder por convoy');
  r = await call(C, `public.organizer_convoy($1, 'Rob', '25', false)`, [R1]);
  ok(!r.ok, 'convoy no válido rechazado');
  r = await call(C, `public.organizer_convoy($1, 'Zeddexx', '2', false)`, [R1]);
  ok(!r.ok && /apuntada/.test(r.error), 'NO se puede meter en un convoy a quien no está apuntado');
  notes = (await as(A, 'select public.my_notifications() as n')).rows[0].n;
  ok(notes.some((n) => /convoy 1 y lo lideras tú/.test(n.text)), 'al miembro le llega un aviso con su convoy');
  sum = await call(A, 'public.routes_signups()');
  s1 = sum.find((x) => x.id === R1);
  ok(s1.me && s1.convoy === '1' && s1.leader, 'cada uno ve en qué convoy va');
  await call(A, `public.route_signup($1, $2, null, 'cambio de nota')`, [R1, carA]);
  ok((await call(A, 'public.routes_signups()')).find((x) => x.id === R1).convoy === '1', 'cambiar la nota no le saca del convoy');
  r = await call(A, 'public.route_unsignup($1)', [R1]);
  ok(r.ok && r.count === 1 && !(await call(A, 'public.routes_signups()')).find((x) => x.id === R1).me, 'desapuntarse');
  ok(!(await call(A, 'public.route_unsignup($1)', [R3])).ok, 'NO se puede desapuntar de una actividad pasada');
}

// --- Puntos de encuentro y plazas
{
  const layouts = (await call(D, 'public.admin_layouts()')).items;
  const salida = layouts.find((l) => l.name.startsWith('Parking de salida'));
  ok(salida && salida.spots.length === 35 && salida.spots.filter((x) => x.leader).length === 7, 'el aparcamiento de salida viene cargado (7 convoyes, 35 plazas, 7 de líder)');
  ok(!(await call(A, `public.admin_save_layout(null, 'Mío', '[]')`)).ok, 'solo los admins crean puntos de encuentro');
  r = await call(D, `public.admin_save_layout(null, 'Prueba', $1)`, [JSON.stringify([{ convoy: 1, plaza: '1', leader: true, lat: 36.8, lng: -2.4 }, { convoy: 1, plaza: '1', lat: 36.8, lng: -2.4 }])]);
  ok(!r.ok && /repetida/.test(r.error), 'plazas repetidas rechazadas');
  r = await call(D, `public.admin_save_layout(null, 'Prueba', $1)`, [JSON.stringify([{ convoy: 1, plaza: '1', lat: 'x', lng: -2.4 }])]);
  ok(!r.ok, 'coordenadas mal rechazadas');

  const carA = (await db.query(`select id from public.user_cars where user_id = $1 and status = 'aprobado' limit 1`, [A])).rows[0].id;

  // Una ruta nueva con ese punto de encuentro
  r = await call(D, 'public.admin_save_activity($1)', [JSON.stringify({ title: 'Ruta con plazas', kind: 'ruta', date: new Date().toISOString().slice(0, 10),
    opens: new Date(Date.now() - 3600e3).toISOString(), closes: new Date(Date.now() + 5 * 3600e3).toISOString(), xp: 100, layout_id: salida.id })]);
  const RP = r.id;
  const acts = (await call(D, 'public.admin_activities()')).items;
  ok(r.ok && acts.find((a) => a.id === RP).layout_id === salida.id && acts.find((a) => a.id === RP).xp === 100, 'la actividad guarda su punto de encuentro (y la lista del panel trae la XP)');

  r = await call(A, `public.route_signup($1, $2, null, '', '1-99')`, [RP, carA]);
  let pp = await call(A, 'public.route_people($1)', [RP]);
  ok(r.ok && pp.me.spot === '1-99' && pp.me.convoy === '1' && !pp.me.leader && pp.layout?.spots.length === 35, 'elegir plaza al apuntarse: la plaza decide el convoy');
  r = await call(B, `public.route_signup($1, $2, null, '', '1-99')`, [RP, bCar.id]);
  ok(!r.ok && /Ghosty/.test(r.error), 'una plaza ocupada no se puede coger (y dice quién la tiene)');
  r = await call(B, `public.route_signup($1, $2, null, '', '1-101')`, [RP, bCar.id]);
  ok(!r.ok && /líder/.test(r.error), 'las plazas de líder no las elige un miembro');
  r = await call(B, `public.route_signup($1, $2, null, '', '9-999')`, [RP, bCar.id]);
  ok(!r.ok && /no existe/.test(r.error), 'plaza que no existe rechazada');
  r = await call(B, `public.route_signup($1, $2, null, '', '5-95')`, [RP, bCar.id]);
  ok(r.ok, 'otra plaza libre, sí');
  r = await call(B, `public.route_signup($1, $2, null, 'nota', null)`, [RP, bCar.id]);
  pp = await call(B, 'public.route_people($1)', [RP]);
  ok(r.ok && pp.me.spot === '5-95' && pp.me.convoy === '5', 'cambiar coche o nota no le quita la plaza');
  r = await call(A, `public.route_signup($1, $2, null, '', '1-97')`, [RP, carA]);
  pp = await call(A, 'public.route_people($1)', [RP]);
  ok(r.ok && pp.me.spot === '1-97', 'cambiarse de plaza');
  ok((await call(B, `public.route_signup($1, $2, null, '', '1-99')`, [RP, bCar.id])).ok, 'la plaza que deja libre la puede coger otro');

  ok(!(await call(A, `public.organizer_spot($1, 'Rob', '1-101')`, [RP])).ok, 'un miembro NO reparte plazas');
  r = await call(C, `public.organizer_spot($1, 'Rob', '1-101')`, [RP]);
  pp = await call(C, 'public.route_people($1)', [RP]);
  const rob = pp.people.find((x) => x.alias === 'Rob');
  ok(r.ok && rob.spot === '1-101' && rob.leader && rob.convoy === '1', 'el organizador pone a alguien en la plaza de líder (y pasa a liderar)');
  r = await call(C, `public.organizer_spot($1, 'Rob', '1-97')`, [RP]);
  ok(!r.ok && /Ghosty/.test(r.error), 'el organizador no pisa la plaza de otro');
  notes = (await as(B, 'select public.my_notifications() as n')).rows[0].n;
  ok(notes.some((n) => /tu plaza es la 101 \(convoy 1\) y lideras el convoy/.test(n.text)), 'aviso al miembro con su plaza');
  r = await call(B, `public.route_signup($1, $2, null, '', null)`, [RP, bCar.id]);
  pp = await call(B, 'public.route_people($1)', [RP]);
  ok(r.ok && pp.me.spot === '1-101', 'el líder puede guardar cambios sin perder su plaza de líder');
  const sum = (await call(B, 'public.routes_signups()')).find((x) => x.id === RP);
  ok(sum.layout && sum.spot === '101' && sum.convoy === '1' && sum.leader, 'en la lista de actividades se ve mi plaza');
  ok(await fails(A, `insert into public.route_signups (route_id, user_id, spot) values ('${RP}', '${D}', '1-93')`), 'nadie escribe plazas a mano');
  ok(await fails(A, 'select * from public.meeting_layouts'), 'nadie lee los puntos de encuentro directamente');

  // Quitar el punto de encuentro de la actividad: las plazas se borran
  r = await call(D, 'public.admin_save_activity($1)', [JSON.stringify({ id: RP, title: 'Ruta con plazas', kind: 'ruta', date: new Date().toISOString().slice(0, 10),
    opens: new Date(Date.now() - 3600e3).toISOString(), closes: new Date(Date.now() + 5 * 3600e3).toISOString(), xp: 100, layout_id: null })]);
  pp = await call(C, 'public.route_people($1)', [RP]);
  ok(r.ok && pp.layout === null && pp.people.every((x) => !x.spot && !x.convoy), 'sin punto de encuentro, las plazas se quitan');
}

// --- La camiseta del nivel 20 y las imágenes propias de la web
{
  const l20 = (await call(null, 'public.season_info()')).levels.find((l) => l.level === 20);
  ok(l20.free.image?.src === '/img/recompensas/camiseta-t1/espalda' && l20.free.image.gallery.length === 7, 'nivel 20: la camiseta con su galería (delante, detrás, puesta, doblada y mangas)');
  r = await call(D, `public.admin_save_level($1)`, [JSON.stringify({ level: 20, xp: 100, free: { name: 'Camiseta de temporada', type: 'objeto', image: l20.free.image }, premium: { name: 'Reconocimiento de temporada 1', type: 'objeto' } })]);
  ok(r.ok, 'el admin puede guardar el nivel 20 sin perder la camiseta');
  r = await call(D, `public.admin_save_level($1)`, [JSON.stringify({ level: 20, xp: 100, free: { name: 'X', type: 'objeto', image: { src: 'https://malo.example/x' } } })]);
  ok(!r.ok, 'NO se aceptan imágenes de otras webs');
}

// --- Temporada nueva: los puntos empiezan de cero
await db.exec(`update public.seasons set is_active = false; update public.seasons set is_active = true where name = 'Temporada 2';`);
lb = (await as(null, 'select * from public.leaderboard(10)')).rows;
ok(lb.length === 0, 'al activar una temporada nueva, el ranking empieza de cero');

console.log(failures ? `\n${failures} prueba(s) fallida(s)` : '\nTodo correcto');
process.exit(failures ? 1 : 0);
