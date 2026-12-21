import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ConvoyMap } from '../convoy-map/convoy-map';
import { OfficialRoutes } from '../official-routes/official-routes';
import { RouteGallery } from '../route-gallery/route-gallery';
import { ScrollService } from '../../services/scroll.service';

@Component({
  selector: 'app-routes-section',
  imports: [OfficialRoutes, ConvoyMap, RouteGallery],
  templateUrl: './routes-section.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ['.routes--album { padding-block: clamp(6rem,9vw,8rem) 3rem; }'],
})
export class RoutesSection { protected readonly scroll = inject(ScrollService); }
