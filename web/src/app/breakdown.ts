import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-breakdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './breakdown.html',
  styleUrl: './breakdown.css',
})
export class Breakdown {
  readonly score = input.required<string>();
  readonly debris = Array.from({ length: 14 }, (_, i) => ({
    x: (i % 2 ? 1 : -1) * (17 + ((i * 19) % 54)),
    rise: 12 + ((i * 13) % 37),
    spin: (i % 2 ? 1 : -1) * (220 + i * 42),
    size: 2.4 + ((i * 7) % 11) * 0.4,
    delay: (i * 29) % 120,
  }));
  readonly sparks = Array.from({ length: 42 }, (_, i) => ({
    angle: i * 137.5,
    length: 14 + ((i * 23) % 39),
    delay: (i * 43) % 180,
  }));
}
