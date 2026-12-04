import type { Transport } from './pass-api';

/**
 * En la web publicada no existe el modo demo: este archivo sustituye a
 * transport-dev.ts al compilar (angular.json → fileReplacements), así la base
 * de datos del navegador (PGlite) ni siquiera se incluye en la web.
 */
export const DevTransport = class {
  constructor() {
    throw new Error('El modo demo solo existe en desarrollo.');
  }
} as unknown as new () => Transport;
