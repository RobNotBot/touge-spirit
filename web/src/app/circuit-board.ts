import {
  Component,
  input,
  output,
  ChangeDetectionStrategy,
  signal,
} from '@angular/core';
import { Circuit } from './circuit';

@Component({
  selector: 'app-circuit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './circuit-board.html',
  styleUrl: './circuit-board.css',
})
export class CircuitBoard {
  readonly match = input.required<Circuit>();
  readonly finish = output<void>();
  readonly leave = output<void>();
  readonly confirming = signal(false);
  advance() {
    const m = this.match();
    m.advance();
    if (m.phase === 'over') this.finish.emit();
  }
}
