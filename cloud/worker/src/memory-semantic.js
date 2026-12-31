const EMBEDDING_MODEL = "@cf/baai/bge-m3";
const MAX_VECTOR_DIMENSIONS = 1024;

export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || left.length === 0 || left.length > MAX_VECTOR_DIMENSIONS) return 0;
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let i = 0; i < left.length; i++) {
    const a = Number(left[i]), b = Number(right[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b; leftNorm += a * a; rightNorm += b * b;
  }
  return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
}

export async function createMemoryEmbedding(ai, text) {
  if (!ai?.run || typeof text !== "string" || !text.trim()) return null;
  try {
    const response = await ai.run(EMBEDDING_MODEL, { text: [text.trim().slice(0, 2000)] });
    const vector = response?.data?.[0];
    if (!Array.isArray(vector) || vector.length !== MAX_VECTOR_DIMENSIONS || !vector.every(Number.isFinite)) return null;
    return vector;
  } catch {
    return null;
  }
}

export async function searchMemoryRows({ ai, query, rows, limit = 10 }) {
  const boundedLimit = Math.max(1, Math.min(50, Number(limit) || 10));
  const queryVector = await createMemoryEmbedding(ai, query);
  const ranked = (Array.isArray(rows) ? rows : []).map(row => {
    let vector = null;
    try { vector = typeof row.embedding_json === "string" ? JSON.parse(row.embedding_json) : row.embedding; } catch {}
    const validVector = queryVector && Array.isArray(vector) && vector.length === MAX_VECTOR_DIMENSIONS && vector.every(Number.isFinite);
    const semanticScore = validVector ? cosineSimilarity(queryVector, vector) : 0;
    const normalizedQuery = String(query || "").toLocaleLowerCase();
    const normalizedContent = String(row.content || "").toLocaleLowerCase();
    const terms = [...new Set(normalizedQuery.match(/[\p{L}\p{N}]{2,}/gu) || [])].slice(0, 12);
    const lexicalScore = terms.length ? terms.filter(term => normalizedContent.includes(term)).length / terms.length : 0;
    const relevance = validVector ? semanticScore : lexicalScore * (queryVector ? 0.5 : 1);
    const { embedding_json, embedding, ...publicRow } = row;
    return { ...publicRow, semantic_score: semanticScore, lexical_score: lexicalScore, relevance };
  }).filter(row => row.semantic_score > 0 ? row.semantic_score >= 0.35 : row.lexical_score >= 0.01)
    .sort((a, b) => b.relevance - a.relevance || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, boundedLimit);
  return { memory: ranked, mode: queryVector && ranked.some(row => row.semantic_score > 0) ? "semantic" : "lexical_fallback" };
}
