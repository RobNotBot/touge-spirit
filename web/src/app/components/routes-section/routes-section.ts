import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ConvoyMap } from '../convoy-map/convoy-map';
import { OfficialRoutes } from '../official-routes/official-routes';

@Component({
  selector: 'app-routes-section',
  imports: [OfficialRoutes, ConvoyMap],
  templateUrl: './routes-section.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoutesSection {}
