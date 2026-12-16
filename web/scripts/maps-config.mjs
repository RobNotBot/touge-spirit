import {writeFileSync} from 'node:fs';
// Browser key restricted to Maps JavaScript API and the production origin.
const candidate=(process.env.GOOGLE_MAPS_API_KEY??'').trim();
const key=process.env.VERCEL_ENV==='production' && /^AIza[\w-]{35}$/.test(candidate)?candidate:null;
writeFileSync('dist/touge-spirit/browser/maps-config.json',JSON.stringify({key}));
