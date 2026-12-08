import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { KIND_LABEL, SUPPORTER_COLOR } from '../../pass.config';
import { AccountGarageService } from '../../services/account-garage.service';
import { REWARD_TYPE } from '../../pass.config';
import type { ActivityKind, CarPhoto, MeetingLayout, PassLevel, RewardType } from '../../services/pass-api';
import { parseSpots, spotsToText } from '../../utils/spots';
import { resizeImage } from '../../utils/image';
import { PassService } from '../../services/pass.service';
import { Icon } from '../icon/icon';

type Tab = 'actividades' | 'miembros' | 'recompensas' | 'finanzas' | 'temporada' | 'talleres';
interface Activity { id: string; title: string; kind: ActivityKind; date: string; xp: number; counts: boolean; opens: string; closes: string; attendees: number; signups: number; layout_id: number | null }
interface AdminLayout extends MeetingLayout { routes: number }
interface Member { alias: string; is_admin: boolean; is_organizer: boolean; level: number; xp: number; premium: boolean; supporter: string | null; missions: { code: string; progress: number }[] }
interface AdminMission { code: string; title: string; description: string; kind: string; target: number; reward: string | null; physical: boolean; active: boolean }
interface Finance {
  contributions: { id: number; alias: string | null; amount: number; method: string | null; note: string | null; paid_on: string }[];
  passes: { alias: string; amount: number; method: string | null; paid_on: string }[];
  treasury: { id: number; kind: string; amount: number; concept: string; category: string; moved_on: string }[];
}
interface Claim { id: number; workshop: string; alias: string; message: string; created_at: string; current_owner: string | null }
interface Season { id: number; name: string; starts_on: string; ends_on: string | null; levels: number; main_levels: number; active: boolean }
interface RewardItem { kind: 'nivel' | 'mision'; alias: string; season: number; season_name: string; ref: string; text: string; source: string; photo: CarPhoto | null; claimed_at: string; delivered_at: string | null; delivered_by: string | null }
interface MemberDetail { alias: string; xp: number; level: number; adjustments: { amount: number; reason: string | null; at: string; by: string | null }[]; history: { title: string; date: string; xp: number }[]; track: PassLevel[] }

const fmtDT = (iso: string) => iso.slice(0, 16);

/** Panel de administración (solo admins). Todo pasa por funciones SQL que comprueban is_admin. */
@Component({
  selector: 'app-admin-panel',
  imports: [Icon],
  templateUrl: './admin-panel.html',
  styleUrl: './admin-panel.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminPanel {
  readonly open = input(false);
  readonly closed = output<void>();

  protected readonly pass = inject(PassService);
  private readonly account = inject(AccountGarageService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly kinds = Object.entries(KIND_LABEL) as [ActivityKind, string][];
  protected readonly kindLabel = KIND_LABEL;
  protected readonly supporterColor = SUPPORTER_COLOR;
  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'actividades', label: 'Actividades' }, { id: 'miembros', label: 'Miembros' }, { id: 'recompensas', label: 'Entregas' },
    { id: 'finanzas', label: 'Finanzas' }, { id: 'temporada', label: 'Temporada' }, { id: 'talleres', label: 'Talleres' },
  ];
  protected readonly tab = signal<Tab>('actividades');
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly busy = signal(false);

  protected readonly activities = signal<Activity[]>([]);
  protected readonly editing = signal<Partial<Activity> | null>(null);
  /** Puntos de encuentro (plazas del aparcamiento) y el que se está editando. */
  protected readonly layouts = signal<AdminLayout[]>([]);
  protected readonly editLayout = signal<{ id: number | null; name: string } | null>(null);
  protected readonly layoutText = signal('');
  protected readonly layoutParsed = computed(() => parseSpots(this.layoutText()));
  protected readonly layoutConvoys = computed(() => new Set(this.layoutParsed().spots.map((s) => s.convoy)).size);
  protected readonly members = signal<Member[]>([]);
  protected readonly memberQuery = signal('');
  protected readonly rewards = signal<RewardItem[]>([]);
  protected readonly showHistory = signal(false);
  protected readonly detail = signal<MemberDetail | null>(null);
  protected readonly rewardTypes = Object.entries(REWARD_TYPE) as [RewardType, { label: string }][];
  /** Imágenes subidas para el nivel que se está editando (por pista). */
  protected readonly levelImages = signal<Record<string, CarPhoto | null>>({});
  protected readonly editLevel = signal<number | null>(null);
  protected readonly finance = signal<Finance | null>(null);
  protected readonly seasons = signal<Season[]>([]);
  protected readonly missions = signal<AdminMission[]>([]);
  protected readonly editMission = signal<Partial<AdminMission> | null>(null);
  protected readonly claims = signal<Claim[]>([]);
  protected readonly levels = this.pass.levels;

  constructor() {
    effect(() => {
      const open = this.open();
      const d = this.dialog().nativeElement;
      untracked(() => {
        if (open && !d.open) {
          d.showModal();
          void this.load(this.tab());
        } else if (!open && d.open) d.close();
      });
    });
  }

  protected close() {
    this.closed.emit();
  }

  protected go(t: Tab) {
    this.tab.set(t);
    this.msg.set(null);
    void this.load(t);
  }

  protected openCars() {
    this.close();
    this.account.show();
  }

  /** Ejecuta una acción y muestra el resultado. */
  private async act(fn: string, args: Record<string, unknown>, ok: string, reload: Tab | null = this.tab()) {
    this.busy.set(true);
    try {
      const r = await this.pass.call(fn, args);
      this.msg.set(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error });
      if (r.ok && reload) await this.load(reload);
      return r.ok;
    } finally {
      this.busy.set(false);
    }
  }

  private async load(t: Tab) {
    const get = async <T extends object>(fn: string, args?: Record<string, unknown>) => {
      const r = await this.pass.call<T>(fn, args);
      if (!r.ok) this.msg.set({ ok: false, text: r.error });
      return r.ok ? (r as T) : null;
    };
    if (t === 'actividades') {
      const [acts, lays] = await Promise.all([get<{ items: Activity[] }>('admin_activities'), get<{ items: AdminLayout[] }>('admin_layouts')]);
      this.activities.set(acts?.items ?? []);
      this.layouts.set(lays?.items ?? []);
    }
    if (t === 'miembros') {
      this.members.set((await get<{ items: Member[] }>('admin_members', { p_q: this.memberQuery() }))?.items ?? []);
      if (!this.missions().length) this.missions.set((await get<{ items: AdminMission[] }>('admin_missions'))?.items ?? []);
    }
    if (t === 'recompensas') this.rewards.set((await get<{ items: RewardItem[] }>('admin_rewards'))?.items ?? []);
    if (t === 'finanzas') this.finance.set(await get<Finance>('admin_finance'));
    if (t === 'temporada') {
      this.seasons.set((await get<{ items: Season[] }>('admin_seasons'))?.items ?? []);
      this.missions.set((await get<{ items: AdminMission[] }>('admin_missions'))?.items ?? []);
      await this.pass.refreshInfo();
    }
    if (t === 'talleres') this.claims.set((await get<{ items: Claim[] }>('admin_workshop_claims'))?.items ?? []);
    if (t === 'actividades' || t === 'temporada') await this.pass.refreshInfo();
  }

  // ------------------------------------------------------------ Actividades
  protected newActivity() {
    const d = new Date().toISOString().slice(0, 10);
    this.editing.set({ title: '', kind: 'ruta', date: d, xp: 100, counts: true, opens: `${d}T08:00`, closes: `${d}T23:59`, layout_id: [...this.layouts()].sort((a, b) => b.routes - a.routes)[0]?.id ?? null });
  }
  protected editActivity(a: Activity) {
    this.editing.set({ ...a, opens: fmtDT(new Date(new Date(a.opens).getTime() - new Date().getTimezoneOffset() * 60000).toISOString()),
      closes: fmtDT(new Date(new Date(a.closes).getTime() - new Date().getTimezoneOffset() * 60000).toISOString()) });
  }
  protected async saveActivity(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const local = (k: string) => new Date(String(f.get(k))).toISOString(); // hora local del navegador → UTC
    const ok = await this.act('admin_save_activity', {
      p: {
        id: this.editing()?.id ?? null, title: f.get('title'), kind: f.get('kind'), date: f.get('date'),
        opens: local('opens'), closes: local('closes'), xp: Number(f.get('xp') || 0), layout_id: f.get('layout_id') || null,
      },
    }, 'Actividad guardada.');
    if (ok) this.editing.set(null);
  }
  protected layoutName(id: number | null | undefined) {
    return this.layouts().find((l) => l.id === id)?.name ?? null;
  }

  // ------------------------------------------------------------ Puntos de encuentro
  protected newLayout() {
    this.editLayout.set({ id: null, name: '' });
    this.layoutText.set('');
  }
  protected startLayout(l: AdminLayout) {
    this.editLayout.set({ id: l.id, name: l.name });
    this.layoutText.set(spotsToText(l.spots));
  }
  protected async saveLayout(e: Event) {
    e.preventDefault();
    const name = String(new FormData(e.target as HTMLFormElement).get('name') ?? '');
    const { spots, errors } = this.layoutParsed();
    if (errors.length) return this.msg.set({ ok: false, text: `No se entiende: «${errors[0]}»` });
    const ok = await this.act('admin_save_layout', { p_id: this.editLayout()?.id ?? null, p_name: name, p_spots: spots }, `Punto de encuentro guardado (${spots.length} plazas).`);
    if (ok) this.editLayout.set(null);
  }
  protected async deleteLayout(l: AdminLayout) {
    if (confirm(`¿Borrar «${l.name}»?${l.routes ? ` Lo usan ${l.routes} actividades: se quedarán sin plazas.` : ''}`))
      await this.act('admin_delete_layout', { p_id: l.id }, 'Punto de encuentro borrado.');
  }
  protected convoysOf(l: MeetingLayout) {
    return new Set(l.spots.map((s) => s.convoy)).size;
  }
  protected async deleteActivity(a: Activity) {
    if (confirm(`¿Borrar «${a.title}»?`)) await this.act('admin_delete_activity', { p_id: a.id }, 'Actividad borrada.');
  }
  protected dt(iso: string) {
    return new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  // ------------------------------------------------------------ Miembros
  protected searchMembers(e: Event) {
    this.memberQuery.set((e.target as HTMLInputElement).value);
    void this.load('miembros');
  }
  protected setOrganizer(m: Member, v: boolean) {
    void this.act('admin_set_organizer', { p_alias: m.alias, p_value: v }, v ? `${m.alias} ya es organizador.` : `${m.alias} ya no es organizador.`);
  }
  protected setPremium(m: Member) {
    if (m.premium) {
      if (confirm(`¿Quitar el premium a ${m.alias}?`)) void this.act('admin_set_premium', { p_alias: m.alias, p_on: false, p_amount: 0, p_method: null }, 'Premium quitado.');
      return;
    }
    const method = prompt(`Activar premium a ${m.alias}. ¿Cómo ha pagado? (bizum, efectivo…)`, 'bizum');
    if (method === null) return;
    const amount = Number(prompt('¿Cuánto ha pagado (€)?', '35')?.replace(',', '.'));
    if (!Number.isFinite(amount)) return;
    void this.act('admin_set_premium', { p_alias: m.alias, p_on: true, p_amount: amount, p_method: method }, `Premium activado para ${m.alias}.`);
  }
  protected contribute(m: Member | null) {
    const who = m?.alias ?? prompt('Apodo de quien aporta (vacío = anónima)', '') ?? null;
    if (who === null) return;
    const amount = Number(prompt(`Aportación de ${who || 'anónimo'} (€)`, '15')?.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) return;
    const method = prompt('¿Cómo ha pagado?', 'bizum') ?? '';
    void this.act('admin_add_contribution', { p_alias: who || null, p_amount: amount, p_method: method, p_note: null, p_paid_on: null },
      'Aportación registrada. ¡Gracias!', m ? 'miembros' : 'finanzas');
  }
  protected addXp(m: Member) {
    const amount = Number(prompt(`XP para ${m.alias} (negativo para quitar; 100 = un nivel)`, '100'));
    if (!Number.isFinite(amount) || !amount) return;
    const reason = prompt('Motivo (lo verá el miembro)', amount > 0 ? 'Desafío especial' : 'Corrección') ?? '';
    void this.act('admin_add_xp', { p_alias: m.alias, p_amount: Math.round(amount), p_reason: reason }, `${amount > 0 ? '+' : ''}${amount} XP a ${m.alias}.`);
  }
  protected async showMember(m: Member) {
    if (this.detail()?.alias === m.alias) return this.detail.set(null);
    const r = await this.pass.call<MemberDetail>('admin_member', { p_alias: m.alias });
    if (r.ok) this.detail.set(r as MemberDetail);
    else this.msg.set({ ok: false, text: r.error });
  }
  protected claimed(d: MemberDetail) {
    return d.track.flatMap((l) => [l.free, l.premium].filter((x) => x && (x.state === 'pending' || x.state === 'done')).map((x) => `N${l.level} ${x!.name}${x!.state === 'pending' ? ' (pendiente)' : ''}`));
  }
  protected pendingCount() {
    return this.rewards().filter((r) => !r.delivered_at).length;
  }
  protected shown() {
    return this.rewards().filter((r) => (this.showHistory() ? !!r.delivered_at : !r.delivered_at));
  }
  protected grant(m: Member, code: string, delta: number) {
    void this.act('admin_grant_mission', { p_code: code, p_alias: m.alias, p_delta: delta }, 'Misión actualizada.');
  }
  protected progressOf(m: Member, code: string) {
    return m.missions.find((x) => x.code === code)?.progress ?? 0;
  }
  protected manualMissions() {
    return this.missions().filter((m) => m.kind === 'manual' && m.active);
  }

  // ------------------------------------------------------------ Entregas
  protected deliver(r: RewardItem) {
    void this.act('admin_deliver', { p_kind: r.kind, p_alias: r.alias, p_season: r.season, p_ref: r.ref, p_delivered: !r.delivered_at },
      r.delivered_at ? 'Marcada otra vez como pendiente.' : `Entregada a ${r.alias}.`);
  }

  // ------------------------------------------------------------ Finanzas
  protected async addMovement(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const f = new FormData(form);
    const ok = await this.act('admin_treasury_add', {
      p_kind: f.get('kind'), p_amount: Number(String(f.get('amount')).replace(',', '.')), p_concept: f.get('concept'),
      p_category: f.get('category'), p_moved_on: f.get('date') || null,
    }, 'Movimiento registrado.');
    if (ok) form.reset();
  }
  protected delMovement(id: number) {
    if (confirm('¿Borrar este movimiento?')) void this.act('admin_treasury_delete', { p_id: id }, 'Movimiento borrado.');
  }
  protected delContribution(id: number) {
    if (confirm('¿Borrar esta aportación? Puede cambiar el rango de quien la hizo.')) void this.act('admin_delete_contribution', { p_id: id }, 'Aportación borrada.');
  }

  // ------------------------------------------------------------ Temporada, niveles y misiones
  protected startLevel(l: PassLevel) {
    this.editLevel.set(this.editLevel() === l.level ? null : l.level);
    this.levelImages.set({ free: l.free?.image ?? null, premium: l.premium?.image ?? null });
  }
  protected async uploadLevelImage(e: Event, track: 'free' | 'premium') {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!f) return;
    this.busy.set(true);
    try {
      const img = await resizeImage(f);
      const up = await this.pass.uploadPhoto({ 640: img[640], 1400: img[1400] }, 'rewards');
      if (!up.src) return this.msg.set({ ok: false, text: up.error ?? 'No se ha podido subir la imagen.' });
      this.levelImages.update((m) => ({ ...m, [track]: { src: up.src!, w: img.w, h: img.h, color: img.color } }));
    } catch {
      this.msg.set({ ok: false, text: 'No se ha podido abrir esa imagen.' });
    } finally {
      this.busy.set(false);
    }
  }
  protected thumb(ph: CarPhoto) {
    return this.pass.photoUrl(ph.src, 640);
  }
  protected async saveLevel(l: PassLevel, e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const rw = (t: 'free' | 'premium') => {
      const name = String(f.get(`${t}_name`) ?? '').trim();
      return name ? { name, type: f.get(`${t}_type`), photo: f.get(`${t}_photo`) === 'on', image: this.levelImages()[t] } : null;
    };
    const ok = await this.act('admin_save_level', { p: { level: l.level, xp: Number(f.get('xp') || 100), free: rw('free'), premium: rw('premium') } }, `Nivel ${l.level} guardado.`);
    if (ok) this.editLevel.set(null);
  }
  protected async newSeason(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    await this.act('admin_new_season', { p_name: f.get('name'), p_starts: f.get('starts'), p_ends: f.get('ends'), p_activate: f.get('activate') === 'on' },
      'Temporada creada (con los niveles de la actual).');
  }
  protected async updateSeason(s: Season, e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    await this.act('admin_update_season', { p_id: s.id, p_name: f.get('name'), p_starts: f.get('starts'), p_ends: f.get('ends'), p_main_levels: Number(f.get('main') || 20) },
      'Temporada actualizada.');
  }
  protected activate(s: Season) {
    if (confirm(`¿Activar «${s.name}»? El ranking y los niveles pasarán a ser los de esta temporada.`))
      void this.act('admin_activate_season', { p_id: s.id }, 'Temporada activada.');
  }
  protected async saveMission(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const ok = await this.act('admin_save_mission', {
      p: {
        code: f.get('code'), title: f.get('title'), description: f.get('description'), kind: f.get('kind'), target: Number(f.get('target') || 1),
        reward: f.get('reward'), physical: f.get('physical') === 'on', active: f.get('active') === 'on',
      },
    }, 'Misión guardada.');
    if (ok) this.editMission.set(null);
  }

  // ------------------------------------------------------------ Talleres
  protected decideClaim(c: Claim, approve: boolean) {
    const note = approve ? null : prompt('Motivo del rechazo (lo verá quien lo pidió)', '') ?? null;
    if (!approve && note === null) return;
    void this.act('admin_decide_claim', { p_id: c.id, p_approve: approve, p_note: note }, approve ? 'Propietario verificado.' : 'Solicitud rechazada.')
      .then((ok) => {
        if (ok) void this.pass.refreshWorkshops();
      });
  }
  protected async addWorkshop(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const f = new FormData(form);
    const ok = await this.act('admin_save_workshop', { p_id: f.get('id'), p_name: f.get('name'), p_active: true }, 'Negocio añadido: su propietario ya puede reclamarlo.');
    if (ok) {
      form.reset();
      await this.pass.refreshWorkshops();
    }
  }
}
