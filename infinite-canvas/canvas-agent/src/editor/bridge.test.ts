import assert from "node:assert/strict";
import test from "node:test";

import { editorBridge } from "./bridge.js";

test("editor bridge delivers frame capture commands and returns browser results", async () => {
    const sessionId = `frame-${Date.now()}`;
    editorBridge.register({ sessionId, capabilities: ["get_frame"] });
    const pending = editorBridge.run("get_frame", {});
    const [command] = editorBridge.takeCommands(sessionId);
    assert.equal(command?.type, "get_frame");
    const frame = { mimeType: "image/png", width: 320, height: 180, dataUrl: "data:image/png;base64,AA==" };
    editorBridge.complete(sessionId, command!.id, true, frame);
    assert.deepEqual(await pending, frame);
    editorBridge.unregister(sessionId);
});

