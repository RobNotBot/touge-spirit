import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthEvent, Transport } from './pass-api';

/** Transporte real: Supabase (se carga solo en el navegador y solo si está configurado). */
export class SupabaseTransport implements Transport {
  private readonly db: SupabaseClient;

  constructor(private readonly url: string, anonKey: string) {
    this.db = createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    });
  }

  radioClient() { return this.db; }

  private static fail(error: { message: string } | null) {
    if (error) throw new Error(error.message);
  }

  async rpc<T>(fn: string, args?: Record<string, unknown>) {
    const { data, error } = await this.db.rpc(fn, args ?? {});
    SupabaseTransport.fail(error);
    return data as T;
  }

  async readTitles() {
    const { data } = await this.db.auth.getSession();
    const list: unknown = data.session?.user.user_metadata?.['ts_titles'];
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string').slice(0,5) : null;
  }

  async writeTitles(titles: string[]) {
    const { error } = await this.db.auth.updateUser({ data: { ts_titles: titles } });
    SupabaseTransport.fail(error);
  }

  async readBadge() {
    const { data } = await this.db.auth.getSession();
    const key = data.session?.user.user_metadata?.['ts_badge'];
    return typeof key === 'string' ? key : null;
  }

  async writeBadge(key: string | null) {
    const { error } = await this.db.auth.updateUser({ data: { ts_badge: key } });
    SupabaseTransport.fail(error);
  }

  async readBanner() {
    const { data } = await this.db.auth.getSession();
    const key = data.session?.user.user_metadata?.['ts_banner'];
    return typeof key === 'string' ? key : null;
  }

  async writeBanner(key: string) {
    const { error } = await this.db.auth.updateUser({ data: { ts_banner: key } });
    SupabaseTransport.fail(error);
  }

  async currentUser() {
    const { data } = await this.db.auth.getSession();
    return data.session?.user.id ?? null;
  }

  onAuth(cb: (event: AuthEvent, userId: string | null) => void) {
    this.db.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') cb('recovery', session?.user.id ?? null);
      else if (event === 'SIGNED_OUT') cb('signed-out', null);
      else if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'USER_UPDATED') cb(session ? 'signed-in' : 'signed-out', session?.user.id ?? null);
    });
  }

  async signUp(email: string, password: string, alias: string) {
    const { data, error } = await this.db.auth.signUp({
      email,
      password,
      options: { data: { alias }, emailRedirectTo: `${location.origin}/#pase` },
    });
    SupabaseTransport.fail(error);
    return { needsConfirmation: !data.session };
  }

  async signIn(email: string, password: string) {
    const { error } = await this.db.auth.signInWithPassword({ email, password });
    SupabaseTransport.fail(error);
  }

  async signOut() {
    try {
      const registration=await navigator.serviceWorker?.getRegistration('/');
      const sub=await registration?.pushManager?.getSubscription();
      if(sub){
        await Promise.allSettled([sub.unsubscribe(),this.rpc('ts_push_device',{p_action:'remove',p_endpoint:sub.endpoint})]);
      }
    } catch { /* La salida de la cuenta sigue disponible sin soporte push. */ }
    const { error } = await this.db.auth.signOut();
    SupabaseTransport.fail(error);
  }

  async sendReset(email: string) {
    const { error } = await this.db.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/#pase` });
    SupabaseTransport.fail(error);
  }

  async setPassword(password: string) {
    const { error } = await this.db.auth.updateUser({ password });
    SupabaseTransport.fail(error);
  }

  async upload(bucket: string, path: string, file: Blob, contentType: string) {
    const { error } = await this.db.storage.from(bucket).upload(path, file, { contentType, cacheControl: '31536000', upsert: false });
    SupabaseTransport.fail(error);
  }

  async remove(bucket: string, paths: string[]) {
    const { data, error } = await this.db.storage.from(bucket).remove(paths);
    SupabaseTransport.fail(error);
    return data?.length ?? 0;
  }

  async signedUrls(bucket: string, paths: string[], seconds: number) {
    const { data, error } = await this.db.storage.from(bucket).createSignedUrls(paths, seconds);
    SupabaseTransport.fail(error);
    const urls: Record<string, string> = {};
    for (const d of data ?? []) if (d.path && d.signedUrl) urls[d.path] = d.signedUrl;
    return urls;
  }

  publicUrl(bucket: string, path: string) {
    return `${this.url}/storage/v1/object/public/${bucket}/${path}`;
  }
}
