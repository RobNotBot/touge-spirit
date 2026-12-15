import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const dir='scripts/ocr/node_modules/';
mkdirSync('public/ocr',{recursive:true});
for(const f of ['tesseract.min.js','worker.min.js'])copyFileSync(dir+'tesseract.js/dist/'+f,'public/ocr/'+f);
const core='tesseract-core-lstm.wasm.js';
copyFileSync(dir+'tesseract.js-core/'+core,'public/ocr/'+core);
writeFileSync('public/ocr/spa.traineddata',gunzipSync(readFileSync(dir+'@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz')));
