import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { IconDefinition } from '@fortawesome/fontawesome-common-types';
import { faInstagram, faTiktok, faWhatsapp, faYoutube } from '@fortawesome/free-brands-svg-icons';
import { faCopy } from '@fortawesome/free-regular-svg-icons';
import {
  faArrowLeft,
  faArrowRight,
  faArrowUp,
  faArrowUpRightFromSquare,
  faAward,
  faBook,
  faBullseye,
  faCalendarDays,
  faCamera,
  faChevronLeft,
  faChevronRight,
  faCrown,
  faImage,
  faKey,
  faLock,
  faNoteSticky,
  faShirt,
  faTag,
  faUsers,
  faWind,
  faBullhorn,
  faWalkieTalkie,
  faCandyCane,
  faCarSide,
  faCircleCheck,
  faLocationDot,
  faPen,
  faPhone,
  faTrashCan,
  faComments,
  faScrewdriverWrench,
  faFlagCheckered,
  faGaugeHigh,
  faGears,
  faGift,
  faMagnifyingGlass,
  faMedal,
  faMusic,
  faPlay,
  faRightFromBracket,
  faRoute,
  faRuler,
  faStar,
  faStop,
  faTicket,
  faTree,
  faUser,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';

/**
 * Iconos de Font Awesome en SVG. Solo se incluyen en la web los que aparecen aquí,
 * en lugar de descargar la tipografía completa de iconos (~300 KB).
 * Para añadir uno: impórtalo arriba y regístralo en ICONS.
 */
const ICONS = {
  'arrow-left': faArrowLeft,
  'arrow-right': faArrowRight,
  'arrow-up': faArrowUp,
  external: faArrowUpRightFromSquare,
  award: faAward,
  book: faBook,
  bullseye: faBullseye,
  calendar: faCalendarDays,
  camera: faCamera,
  'chevron-left': faChevronLeft,
  'chevron-right': faChevronRight,
  crown: faCrown,
  image: faImage,
  key: faKey,
  lock: faLock,
  'note-sticky': faNoteSticky,
  shirt: faShirt,
  tag: faTag,
  users: faUsers,
  wind: faWind,
  bullhorn: faBullhorn,
  'walkie-talkie': faWalkieTalkie,
  'candy-cane': faCandyCane,
  'car-side': faCarSide,
  'circle-check': faCircleCheck,
  location: faLocationDot,
  pen: faPen,
  phone: faPhone,
  trash: faTrashCan,
  comments: faComments,
  copy: faCopy,
  'flag-checkered': faFlagCheckered,
  gauge: faGaugeHigh,
  gears: faGears,
  gift: faGift,
  instagram: faInstagram,
  logout: faRightFromBracket,
  'magnifying-glass': faMagnifyingGlass,
  medal: faMedal,
  music: faMusic,
  play: faPlay,
  route: faRoute,
  ruler: faRuler,
  wrench: faScrewdriverWrench,
  star: faStar,
  stop: faStop,
  ticket: faTicket,
  tiktok: faTiktok,
  tree: faTree,
  user: faUser,
  whatsapp: faWhatsapp,
  xmark: faXmark,
  youtube: faYoutube,
} satisfies Record<string, IconDefinition>;

export type IconName = keyof typeof ICONS;

/** Uso: <i appIcon="arrow-right"></i> (el <i> conserva los estilos de icono existentes). */
@Component({
  selector: 'i[appIcon]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'icon', 'aria-hidden': 'true' },
  template: `<svg [attr.viewBox]="viewBox()" focusable="false"><path fill="currentColor" [attr.d]="path()" /></svg>`,
})
export class Icon {
  readonly appIcon = input.required<IconName>();
  private readonly def = computed(() => ICONS[this.appIcon()].icon);
  protected readonly viewBox = computed(() => `0 0 ${this.def()[0]} ${this.def()[1]}`);
  protected readonly path = computed(() => {
    const d = this.def()[4];
    return Array.isArray(d) ? d.join(' ') : d;
  });
}
