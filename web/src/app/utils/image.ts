/** Reduce una imagen a 1400 y 640 px de ancho (WebP, o JPEG si el navegador no sabe) y calcula su color medio. */
export async function resizeImage(file: File): Promise<{ 640: Blob; 1400: Blob; w: number; h: number; color: string }> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const draw = (maxW: number) => {
    const c = document.createElement('canvas');
    const s = Math.min(1, maxW / bmp.width);
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  };
  const encode = (c: HTMLCanvasElement) =>
    new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b?.type === 'image/webp' ? resolve(b) : c.toBlob((j) => (j ? resolve(j) : reject(new Error('blob'))), 'image/jpeg', 0.85)), 'image/webp', 0.85));
  const big = draw(1400);
  const small = draw(640);
  const px = document.createElement('canvas');
  px.width = px.height = 1;
  const ctx = px.getContext('2d')!;
  ctx.drawImage(big, 0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return { 1400: await encode(big), 640: await encode(small), w: big.width, h: big.height, color: `rgb(${r},${g},${b})` };
}
