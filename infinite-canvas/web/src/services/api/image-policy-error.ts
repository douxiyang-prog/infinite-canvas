const COPYRIGHT_OUTPUT_POLICY = /OutputImageSensitiveContentDetected|output image.{0,160}copyright restrictions?/i;

export function isImageCopyrightPolicyError(value: unknown) {
    if (!value) return false;
    if (typeof value === "string") return COPYRIGHT_OUTPUT_POLICY.test(value);
    try {
        return COPYRIGHT_OUTPUT_POLICY.test(JSON.stringify(value) || "");
    } catch {
        return false;
    }
}
