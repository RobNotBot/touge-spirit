import { ChangeDetectionStrategy, Component } from '@angular/core';
import { OfficialRoutes } from '../official-routes/official-routes';

@Component({
  selector: 'app-routes-section',
  imports: [OfficialRoutes],
  templateUrl: './routes-section.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoutesSection {}
