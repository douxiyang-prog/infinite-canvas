const ALPHA_THRESHOLD = 8;

/** Remove every visible cutout pixel from the returned base image, leaving transparent holes. */
export async function subtractLayersFromBase(baseDataUrl: string, layerDataUrls: string[]) {
    if (!layerDataUrls.length) return baseDataUrl;
    const base = await loadImage(baseDataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = base.naturalWidth;
    canvas.height = base.naturalHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Unable to create layer composition canvas");
    context.drawImage(base, 0, 0);
    const basePixels = context.getImageData(0, 0, canvas.width, canvas.height);

    for (const layerDataUrl of layerDataUrls) {
        const layer = await loadImage(layerDataUrl);
        if (layer.naturalWidth !== canvas.width || layer.naturalHeight !== canvas.height) continue;
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(layer, 0, 0);
        const layerPixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let index = 3; index < layerPixels.length; index += 4) {
            if (layerPixels[index] > ALPHA_THRESHOLD) basePixels.data[index] = 0;
        }
    }

    context.putImageData(basePixels, 0, 0);
    return canvas.toDataURL("image/png");
}

function loadImage(src: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Unable to read layer image"));
        image.src = src;
    });
}
