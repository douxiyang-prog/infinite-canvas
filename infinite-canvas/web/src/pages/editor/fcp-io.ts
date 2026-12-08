type Writable = { write: (data: Blob | string) => Promise<void>; close: () => Promise<void> };
type SaveHandle = { createWritable: () => Promise<Writable> };
type OpenHandle = { getFile: () => Promise<File> };
type PickerWindow = Window & {
    showSaveFilePicker?: (options: {
        suggestedName?: string;
        types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<SaveHandle>;
    showOpenFilePicker?: (options: {
        types?: Array<{ description: string; accept: Record<string, string[]> }>;
        multiple?: boolean;
    }) => Promise<OpenHandle[]>;
};

const XML_TYPES = [{ description: "FCP7 XML", accept: { "text/xml": [".xml"] } }];

export async function saveXmlFile(xml: string, suggestedName: string) {
    const picker = (window as PickerWindow).showSaveFilePicker;
    if (picker) {
        try {
            const handle = await picker({ suggestedName, types: XML_TYPES });
            const writable = await handle.createWritable();
            await writable.write(xml);
            await writable.close();
            return true;
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return false;
            // Not available in this context; fall back to a normal download.
        }
    }
    const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = suggestedName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
}

export async function openXmlFile() {
    const picker = (window as PickerWindow).showOpenFilePicker;
    if (picker) {
        try {
            const [handle] = await picker({ types: XML_TYPES, multiple: false });
            if (!handle) return null;
            return await handle.getFile();
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return null;
            // Not available in this context; fall back to a file input.
        }
    }
    return new Promise<File | null>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".xml,text/xml";
        input.onchange = () => {
            resolve(input.files?.[0] ?? null);
            input.remove();
        };
        input.oncancel = () => {
            resolve(null);
            input.remove();
        };
        input.click();
    });
}
