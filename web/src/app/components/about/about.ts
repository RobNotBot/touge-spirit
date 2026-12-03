import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RevealDirective } from '../../directives/reveal.directive';

/** Quiénes somos: "No somos un grupo de carreras" y los cuatro lemas del club. */
@Component({
  selector: 'app-about',
  imports: [RevealDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="section about" id="nosotros" aria-labelledby="about-title">
      <div class="container about__grid">
        <div class="about__intro reveal">
          <p class="section-head__num">峠の魂</p>
          <h2 id="about-title" class="section-head__title">No somos un grupo <em>de carreras</em></h2>
          <p class="about__lead"><strong>Touge (峠)</strong> es como se llaman en Japón los puertos de montaña: carreteras de curvas donde nació buena parte de la cultura del motor que nos inspira.</p>
          <p>Touge Spirit nace en Almería para disfrutar de nuestros coches y de nuestras carreteras sin dar mala imagen ni perjudicar a nadie. Rutas organizadas, quedadas y buen rollo. Para cada cosa hay un momento y un lugar.</p>
        </div>
        <ul class="pillars">
          @for (p of pillars; track p.title) {
            <li class="pillar reveal">
              <h3>{{ p.title }}<br>{{ p.title2 }}</h3>
              <p>{{ p.text }}</p>
            </li>
          }
        </ul>
      </div>
    </section>
  `,
})
export class About {
  protected readonly pillars = [
    { title: 'Drive together.', title2: 'Arrive together.', text: 'Salidas organizadas por Almería y alrededores, con punto de encuentro, horarios y recorrido.' },
    { title: 'Every car', title2: 'has a story.', text: 'Da igual la marca, la potencia o las modificaciones. No competimos por quién tiene el mejor coche.' },
    { title: 'Talk cars.', title2: 'Share passion.', text: 'Mecánica, modificaciones, fotos, consejos y alguna que otra risa en el chat general.' },
    { title: 'Respect', title2: 'the road.', text: 'Normas claras: sin adelantamientos, sin espectáculos y respeto a vecinos y conductores.' },
  ];
}
