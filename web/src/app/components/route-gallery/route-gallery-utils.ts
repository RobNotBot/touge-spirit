export interface AlbumPhoto {
  id: string;
  route_id: string;
  author_alias: string;
  storage_path: string;
  width: number;
  height: number;
  created_at: string;
}

export interface AlbumRoute {
  id: string;
  title: string;
  date: string;
  checkin_closes: string;
}

export const ALBUM_BUCKET = 'route-albums';
export const albumHash = (routeId: string) => '#album/' + encodeURIComponent(routeId);
export const albumUrl = (routeId: string) => 'https://touge-spirit.vercel.app/' + albumHash(routeId);
export const albumShare = (route: AlbumRoute) => 'https://wa.me/?text=' +
  encodeURIComponent('Fotos de la ruta: ' + route.title + '\n' + albumUrl(route.id));
export const albumThumb = (path: string) => path.replace(/\.jpg$/, '-thumb.jpg');
export const fileSafe = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'touge-spirit';
export const photoName = (photo: AlbumPhoto) => fileSafe(photo.author_alias) + '-' + photo.id.slice(0, 8) + '.jpg';

export function groupAlbumPhotos(photos: AlbumPhoto[]) {
  const groups = new Map<string, { id: string; alias: string; photos: AlbumPhoto[] }>();
  for (const photo of photos) {
    // El segmento de autor identifica al mismo usuario aunque cambie su apodo.
    const id = photo.storage_path.split('/')[1] || photo.author_alias;
    let group = groups.get(id);
    if (!group) {
      group = { id, alias: photo.author_alias, photos: [] };
      groups.set(id, group);
    }
    group.photos.push(photo);
  }
  return [...groups.values()];
}

/** JPEG sin metadatos de ubicación, con tamaño original limitado a 2560 px por lado. */
export async function prepareAlbumPhoto(file: File) {
  let picture: ImageBitmap | HTMLImageElement;
  let objectUrl: string | null = null;
  try {
    try { picture = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch {
      objectUrl = URL.createObjectURL(file);
      picture = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('No se pudo abrir la imagen. Prueba con JPG, PNG o WebP.'));
        image.src = objectUrl!;
      });
    }
    const w = picture.width, h = picture.height;
    if (w < 1 || h < 1) throw new Error('Imagen vacía.');
    const encode = (max: number, quality: number) => {
      const ratio = Math.min(1, max / Math.max(w, h));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * ratio));
      canvas.height = Math.max(1, Math.round(h * ratio));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se puede procesar esta imagen.');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
      return new Promise<{ blob: Blob; width: number; height: number }>((resolve, reject) =>
        canvas.toBlob(blob => blob ? resolve({ blob, width: canvas.width, height: canvas.height }) : reject(new Error('No se pudo procesar la foto.')), 'image/jpeg', quality));
    };
    try {
      const full = await encode(2560, 0.9);
      const thumb = await encode(640, 0.76);
      if (full.blob.size > 6 * 1024 * 1024) throw new Error('La foto pesa demasiado.');
      return { full: full.blob, thumb: thumb.blob, width: full.width, height: full.height };
    } finally { if ('close' in picture) picture.close(); }
  } finally { if (objectUrl) URL.revokeObjectURL(objectUrl); }
}
