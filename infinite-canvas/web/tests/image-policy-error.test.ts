import { expect, test } from "bun:test";

import { isImageCopyrightPolicyError } from "../src/services/api/image-policy-error";

test("recognizes the output copyright policy code in structured responses", () => {
    expect(
        isImageCopyrightPolicyError({
            error: "OutputImageSensitiveContentDetected.PolicyViolation",
            message: "The output image may be related to copyright restrictions.",
            type: "invalid_request_error",
        }),
    ).toBe(true);
});

test("recognizes serialized provider error details", () => {
    expect(isImageCopyrightPolicyError('{"error":"OutputImageSensitiveContentDetected.PolicyViolation","message":"The output image may be related to copyright restrictions."}')).toBe(true);
});

test("does not mislabel unrelated image errors as copyright violations", () => {
    expect(isImageCopyrightPolicyError({ error: "invalid_request_error", message: "Unsupported image size" })).toBe(false);
    expect(isImageCopyrightPolicyError("HTTP 429: rate limit exceeded")).toBe(false);
});
