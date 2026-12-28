import { PGlite } from '@electric-sql/pglite';
// El mismo esquema que se pega en Supabase: la demo prueba exactamente las mismas reglas.
import schema from '../../../../supabase/schema.sql';
import type { AuthEvent, Transport } from './pass-api';

/**
 * SOLO DESARROLLO (npm run dev + /?pase-demo). La base de datos de verdad
 * (supabase/schema.sql) ejecutándose en el navegador con PGlite, con lo mínimo
 * de Supabase imitado (usuarios, roles y almacenamiento en memoria).
 * En la web publicada este archivo se sustituye por transport-dev.prod.ts.
 *
 * La primera cuenta que se crea es admin y organizadora. Hay miembros de
 * prueba ("Piloto demo 1/2/3", contraseña "demo-pass") con actividades y una reseña.
 */
const STUBS = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant execute on function auth.uid() to anon, authenticated;
  create schema storage;
  grant usage on schema storage to anon, authenticated;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now());
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

const DEMO = ['d1d1d1d1-0000-4000-8000-000000000001', 'd1d1d1d1-0000-4000-8000-000000000002', 'd1d1d1d1-0000-4000-8000-000000000003'];
const SEED = `
  insert into auth.users values
    ('${DEMO[0]}', '{"alias":"Piloto demo 1"}'), ('${DEMO[1]}', '{"alias":"Piloto demo 2"}'), ('${DEMO[2]}', '{"alias":"Piloto demo 3"}');
  insert into public.routes (season_id, title, kind, date, points, checkin_opens, checkin_closes)
  select s.id, v.title, v.kind, v.d, 0, v.o, v.c from public.seasons s,
    (values ('Ruta 5 · Sierra Alhamilla', 'ruta', current_date - 14, now() - interval '14 day', now() - interval '13 day'),
            ('Ruta 6 · Níjar', 'ruta', current_date - 7, now() - interval '7 day', now() - interval '6 day'),
            ('Ruta de prueba abierta', 'ruta', current_date, now() - interval '1 hour', now() + interval '6 hour'),
            ('Recogida solidaria de juguetes', 'solidaria', current_date + 10, now() + interval '10 day', now() + interval '11 day'))
      as v(title, kind, d, o, c)
   where s.is_active;
  insert into public.checkins (user_id, route_id)
  select u.id, r.id from (values ('${DEMO[0]}'::uuid), ('${DEMO[1]}'::uuid)) u(id)
    join public.routes r on r.title in ('Ruta 5 · Sierra Alhamilla', 'Ruta 6 · Níjar');
  insert into public.checkins (user_id, route_id)
  select '${DEMO[2]}', id from public.routes where title = 'Ruta 6 · Níjar';
  insert into public.contributions (user_id, amount, method) values ('${DEMO[0]}', 25, 'bizum');
  insert into public.reviews (workshop_id, user_id, car, service, rating, body)
  values ('cda-sport-service', '${DEMO[1]}', 'Honda Civic EK', 'suspension', 5,
          'Reseña de prueba: montaje de coilovers y alineado. Trato muy bueno y lo tuvieron en el día.');
`;

export class DevTransport implements Transport {
  private db!: PGlite;
  private ready: Promise<void>;
  private user: string | null = null;
  private users = new Map<string, { id: string; password: string }>();
  private listeners: ((e: AuthEvent, id: string | null) => void)[] = [];
  private files = new Map<string, string>();
  private kinds = new Map<string, { set: boolean; scalar: boolean; type: string }>();

  constructor() {
    this.ready = this.init();
  }

  private async init() {
    const [pgliteWasmModule, initdbWasmModule, fsBundle] = await Promise.all([
      WebAssembly.compileStreaming(fetch('pglite/pglite.wasm')),
      WebAssembly.compileStreaming(fetch('pglite/initdb.wasm')),
      fetch('pglite/pglite.data').then((r) => r.blob()),
    ]);
    this.db = await PGlite.create({ pgliteWasmModule, initdbWasmModule, fsBundle });
    await this.db.exec(STUBS);
    await this.db.exec(schema);
    await this.db.exec(SEED);
    for (const [i, id] of DEMO.entries()) this.users.set(`demo${i + 1}@example.test`, { id, password: 'demo-pass' });
  }

  /** ¿La función devuelve un conjunto o un valor? (como hace PostgREST) */
  private async shape(fn: string) {
    let k = this.kinds.get(fn);
    if (!k) {
      const r = await this.db.query<{ retset: boolean; type: string }>(
        `select proretset as retset, prorettype::regtype::text as type from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace limit 1`, [fn]);
      if (!r.rows[0]) throw new Error(`Could not find the function public.${fn}`);
      k = { set: r.rows[0].retset, scalar: r.rows[0].type !== 'record', type: r.rows[0].type };
      this.kinds.set(fn, k);
    }
    return k;
  }

  async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
    await this.ready;
    const shape = await this.shape(fn);
    const names = Object.keys(args);
    const values = names.map((n) => {
      const v = args[n];
      return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
    });
    const sql = `select * from public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})`;
    const res = await this.db.transaction(async (tx) => {
      await tx.exec(`set local role ${this.user ? 'authenticated' : 'anon'}`);
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [this.user ?? '']);
      return tx.query<Record<string, unknown>>(sql, values);
    });
    if (shape.type === 'void') return undefined as T;
    if (shape.set) return (shape.scalar ? res.rows.map((r) => r[fn]) : res.rows) as T;
    return res.rows[0]?.[fn] as T;
  }

  async currentUser() {
    return this.user;
  }

  onAuth(cb: (e: AuthEvent, id: string | null) => void) {
    this.listeners.push(cb);
  }

  private emit(e: AuthEvent) {
    this.listeners.forEach((cb) => cb(e, this.user));
  }

  async signUp(email: string, password: string, alias: string) {
    await this.ready;
    if (this.users.has(email)) throw new Error('User already registered');
    const id = crypto.randomUUID();
    try {
      await this.db.query(`insert into auth.users values ($1, $2)`, [id, JSON.stringify({ alias })]);
    } catch {
      throw new Error('Database error saving new user');
    }
    // La primera cuenta de la demo es admin y organizadora
    if (this.users.size === DEMO.length) await this.db.query(`update public.profiles set is_admin = true, is_organizer = true where id = $1`, [id]);
    this.users.set(email, { id, password });
    this.user = id;
    this.emit('signed-in');
    return { needsConfirmation: false };
  }

  async signIn(email: string, password: string) {
    await this.ready;
    const u = this.users.get(email);
    if (!u || u.password !== password) throw new Error('Invalid login credentials');
    this.user = u.id;
    this.emit('signed-in');
  }

  async signOut() {
    this.user = null;
    this.emit('signed-out');
  }

  async sendReset() {}
  async setPassword() {}

  async upload(bucket: string, path: string, file: Blob) {
    if (!this.user || !path.startsWith(`${this.user}/`)) throw new Error('new row violates row-level security policy');
    this.files.set(`${bucket}/${path}`, URL.createObjectURL(file));
  }

  async remove(bucket: string, paths: string[]) {
    let n = 0;
    for (const p of paths) {
      const url = this.files.get(`${bucket}/${p}`);
      if (url) URL.revokeObjectURL(url);
      if (this.files.delete(`${bucket}/${p}`)) n++;
    }
    return n;
  }

  async signedUrls(bucket: string, paths: string[]) {
    return Object.fromEntries(paths.map((p) => [p, this.publicUrl(bucket, p)]));
  }

  publicUrl(bucket: string, path: string) {
    return this.files.get(`${bucket}/${path}`) ?? '';
  }
}
