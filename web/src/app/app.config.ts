import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideClientHydration, withEventReplay } from '@angular/platform-browser';

export const appConfig: ApplicationConfig = {
  // La página se prerenderiza al compilar y Angular la "hidrata" en el navegador.
  providers: [provideBrowserGlobalErrorListeners(), provideClientHydration(withEventReplay())],
};
