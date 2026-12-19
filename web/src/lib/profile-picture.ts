const MAX_SIDE = 512;

/** Shrinks the chosen photo here, so a full-size phone picture fits the upload limit. */
export async function prepareProfilePicture(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("No se pudo abrir esa imagen. Prueba con una foto JPG, PNG o WebP."); }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Tu navegador no pudo preparar la imagen.");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // PNG and WebP may be transparent, which JPEG would turn black.
    const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
    if (!blob) throw new Error("Tu navegador no pudo preparar la imagen.");
    return blob;
  } finally { bitmap.close(); }
}
