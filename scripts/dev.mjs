// Arranca "ng serve" en web/ con el mismo Node que ejecuta este script
// (útil cuando el Node por defecto del sistema es más antiguo que el que pide Angular).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const child = spawn(process.execPath, ['node_modules/@angular/cli/bin/ng.js', 'serve', '--port', '4200', ...process.argv.slice(2)], {
  cwd: web,
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 0));
