import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DEFAULT_LEVELS } from '../../pass.config';
import { PassService } from '../../services/pass.service';

const ranks = ['Común', 'Raro', 'Épico', 'Legendario', 'Mítico'];
const catalog = new Map<string, [number, string]>([
  ['novato', [0, 'Tus primeros pasos en Touge Spirit. Ya tienes un sitio en el convoy.']],
  ['copiloto', [1, 'Representa a quienes comparten la ruta y echan una mano desde el asiento de al lado.']],
  ['espíritu del touge', [2, 'Celebra tu constancia en las rutas y tu vínculo con el grupo.']],
  ['recién llegado a touge spirit', [1, 'Es la bienvenida al sobrepase tras completar el pase principal.']],
  ['novato de temporada 1', [2, 'Recuerdo de tus primeros pasos en el sobrepase de la primera temporada.']],
  ['espíritu navideño', [2, 'Conmemora la temporada navideña de Touge Spirit.']],
  ['leyenda navideña', [3, 'Reconoce a quienes llegaron al penúltimo nivel del sobrepase navideño.']],
  ['fundador', [4, 'Ghosty · Nº 001. Fundó Touge Spirit en Almería y reunió al primer convoy.']],
  ['as de temporada 1', [3, 'La distinción por completar el último nivel del sobrepase de la primera temporada.']],
]);
const clean = (s: string) => s.trim().replace(/^t[ií]tulo\s*:\s*/i, '');

@Component({
  selector: 'app-title-info',
  styles: [`
    :host { grid-template-columns:minmax(0,1fr); min-width:0; max-width:100%; }
    button.title-chip { min-width:0; box-sizing:border-box; white-space:normal; line-height:1.25; text-align:center; }
    .title-chip i { flex:none; }
    .title-chip .label { min-width:0; overflow-wrap:anywhere; text-wrap:balance; }
    dialog.title-sheet { pointer-events:auto; box-sizing:border-box; overflow-wrap:anywhere; }
    dialog.title-sheet[open] { display:flex; flex-direction:column; gap:.55rem; }
    dialog.title-sheet > * { position:static; flex:none; margin:0; }
    dialog.title-sheet .rarity { color:var(--ink); font:700 .8rem/1.45 var(--font-display); letter-spacing:.12em; text-transform:uppercase; }
    dialog.title-sheet h3 { line-height:1.2; text-wrap:balance; }
    dialog.title-sheet h4 { margin-top:.4rem; }
    dialog.title-sheet button { margin-top:.5rem; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="title-chip" [attr.data-title]="label().toLowerCase()" [attr.data-rank]="info().rank"
      [attr.aria-label]="'Ver título ' + label() + ', ' + info().rank" aria-haspopup="dialog" (click)="card.showModal()">
      <i aria-hidden="true">{{ info().mark }}</i><em class="label">{{ label() }}</em>
    </button>
    <dialog #card class="title-sheet" [attr.aria-label]="label()" [attr.data-rank]="info().rank">
      <div class="rarity">峠 · {{ info().rank }}</div>
      <h3>{{ label() }}</h3>
      <p>{{ info().meaning }}</p>
      <h4>Cómo se consigue</h4>
      <p>{{ info().source }}</p>
      <button type="button" (click)="card.close()">Cerrar</button>
    </dialog>
  `,
})
export class TitleInfo {
  protected readonly pass = inject(PassService);
  readonly name = input.required<string>();
  protected readonly label = computed(() => clean(this.name()));
  protected readonly info = computed(() => {
    const key = this.label().toLowerCase();
    const matches = (s: string) => clean(s).toLowerCase() === key;
    const levels = this.pass.profile()?.track ?? (this.pass.levels().length ? this.pass.levels() : DEFAULT_LEVELS);
    if (key === 'fundador') return { rank: 'Mítico', mark: '峠', meaning: catalog.get(key)![1], source: 'Distinción exclusiva de quien fundó Touge Spirit. No se desbloquea con XP.' };
    const sources: string[] = [];
    for (const l of levels) {
      for (const r of [l.free, l.premium]) {
        if (r?.type === 'titulo' && matches(r.name)) {
          sources.push('Alcanza el nivel ' + l.level + ' (' + l.cum + ' XP) y reclama el título en el pase ' +
            (r === l.premium ? 'premium.' : 'gratuito.'));
        }
      }
    }
    for (const m of this.pass.info()?.missions ?? []) {
      if (m.reward_type === 'titulo' && m.reward && matches(m.reward)) {
        sources.push('Misión «' + m.title + '». ' + m.description);
      }
    }
    const [rank, meaning] = catalog.get(key) ?? [0, 'Título de la comunidad Touge Spirit.'];
    return { mark: ['峠', '»', '◆', '✦', '峠'][rank], rank: ranks[rank], meaning, source: sources.join(' ') || 'El pase actual no indica cómo se obtuvo este título.' };
  });
}
