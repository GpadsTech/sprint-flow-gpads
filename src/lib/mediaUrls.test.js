import test from "node:test";
import assert from "node:assert/strict";

import { apiFileUrl } from "./mediaUrls.js";

const origin = "https://sprintflow.example";

test("apiFileUrl preserva links same-origin da API de arquivos", () => {
  assert.equal(apiFileUrl("/api/files/file-123", origin), "/api/files/file-123");
  assert.equal(
    apiFileUrl(`${origin}/api/files/legacy-${"a".repeat(64)}`, origin),
    `/api/files/legacy-${"a".repeat(64)}`,
  );
});

test("apiFileUrl rejeita URLs externos e rotas legadas", () => {
  assert.equal(apiFileUrl("https://files.example/api/files/file-123", origin), null);
  assert.equal(apiFileUrl("https://legacy.example/file-123", origin), null);
  assert.equal(apiFileUrl("/api/legacy/files/file-123", origin), null);
  assert.equal(apiFileUrl("/api/files/", origin), null);
  assert.equal(apiFileUrl("", origin), null);
  assert.equal(apiFileUrl(null, origin), null);
});
