import test from "node:test";
import assert from "node:assert/strict";
import { cosineSimilarity, createMemoryEmbedding, searchMemoryRows } from "../src/memory-semantic.js";

test("cosine similarity validates dimensions and finite values", () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1], [1, 2]), 0);
  assert.equal(cosineSimilarity([NaN], [1]), 0);
});

test("BGE-M3 embedding accepts only a valid 1024-dimensional vector", async () => {
  const vector = Array(1024).fill(0.25);
  const ai = { run: async (model, input) => {
    assert.equal(model, "@cf/baai/bge-m3");
    assert.equal(input.text.length, 1);
    return { data: [vector] };
  }};
  assert.deepEqual(await createMemoryEmbedding(ai, "ý nghĩa tiếng Việt"), vector);
  assert.equal(await createMemoryEmbedding({ run: async () => ({ data: [[1, 2]] }) }, "x"), null);
  assert.equal(await createMemoryEmbedding(null, "x"), null);
});

test("semantic retrieval ranks by vector similarity and keeps lexical fallback for old rows", async () => {
  const queryVector = Array(1024).fill(0);
  queryVector[0] = 1;
  const near = [...queryVector];
  const far = Array(1024).fill(0);
  far[1] = 1;
  const ai = { run: async () => ({ data: [queryVector] }) };
  const rows = [
    { id: "near", content: "memory about unrelated subject", embedding_json: JSON.stringify(near), created_at: "2026-01-01" },
    { id: "far", content: "different topic", embedding_json: JSON.stringify(far), created_at: "2026-01-02" },
    { id: "legacy", content: "cloud memory for vietnamese", embedding_json: null, created_at: "2026-01-03" }
  ];
  const result = await searchMemoryRows({ ai, query: "cloud memory", rows, limit: 5 });
  assert.equal(result.mode, "semantic");
  assert.equal(result.memory[0].id, "near");
  assert.ok(result.memory.some(item => item.id === "legacy"));
});

test("search falls back to lexical ranking when Workers AI is unavailable", async () => {
  const result = await searchMemoryRows({
    ai: null, query: "MA Core memory",
    rows: [{ id: "match", content: "MA Core memory system" }, { id: "other", content: "garden plants" }],
    limit: 5
  });
  assert.equal(result.mode, "lexical_fallback");
  assert.equal(result.memory[0].id, "match");
});

test("search results never expose stored vectors and malformed vectors use lexical fallback", async () => {
  const ai = { run: async () => ({ data: [Array(1024).fill(0.1)] }) };
  const result = await searchMemoryRows({
    ai, query: "MA Core memory",
    rows: [
      { id: "legacy", content: "MA Core memory", embedding_json: null },
      { id: "bad", content: "MA Core memory malformed", embedding_json: JSON.stringify([1, 2, 3]) }
    ],
    limit: 5
  });
  assert.ok(result.memory.every(row => !("embedding_json" in row) && !("embedding" in row)));
  assert.ok(result.memory.some(row => row.id === "legacy" && row.relevance > 0));
  assert.ok(result.memory.some(row => row.id === "bad" && row.relevance > 0));
});
