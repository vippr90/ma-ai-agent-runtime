-- MA Skill Governance: provenance, approval state and immutable manifest fingerprints.
CREATE TABLE IF NOT EXISTS skill_registry (
  id TEXT NOT NULL,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  roles_json TEXT NOT NULL,
  source_url TEXT NOT NULL,
  license TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','quarantined','suspended','revoked')),
  submitted_by TEXT NOT NULL,
  reviewed_by TEXT,
  review_reason TEXT,
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  PRIMARY KEY (id, version)
);
CREATE INDEX IF NOT EXISTS idx_skill_registry_status ON skill_registry(status, created_at DESC);

INSERT OR IGNORE INTO skill_registry
(id,version,title,description,roles_json,source_url,license,manifest_json,manifest_hash,status,submitted_by,reviewed_by,review_reason,created_at,reviewed_at)
VALUES
('memory.recall','1.0.0','Memory Recall','Find recent MA memory entries matching a keyword.','["analyst","researcher","supervisor"]','https://github.com/vippr90/ma-ai-agent-runtime','MIT','{"id":"memory.recall","version":"1.0.0","title":"Memory Recall","description":"Find recent MA memory entries matching a keyword.","roles":["supervisor","researcher","analyst"],"input":"query","steps":[{"tool":"memory.search","input":"query"}]}','ce36f5366c99ca154a5190cf39b3552a6dc009d21157272c03368da4e22780d5','approved','system','system','Built-in static skill; code-pinned manifest.','2026-12-18T00:00:00.000Z','2026-12-18T00:00:00.000Z'),
('system.clock-check','1.0.0','System Clock Check','Return the current UTC timestamp.','["analyst","researcher","supervisor","worker"]','https://github.com/vippr90/ma-ai-agent-runtime','MIT','{"id":"system.clock-check","version":"1.0.0","title":"System Clock Check","description":"Return the current UTC timestamp.","roles":["supervisor","researcher","analyst","worker"],"input":"empty","steps":[{"tool":"system.time","input":"empty"}]}','e9e43298d5048ac31278f836f13873d3c64d1990a6afceed137a9229669b403a','approved','system','system','Built-in static skill; code-pinned manifest.','2026-12-18T00:00:00.000Z','2026-12-18T00:00:00.000Z'),
('context.snapshot','1.0.0','Context Snapshot','Combine a bounded memory lookup with the current UTC timestamp.','["analyst","researcher","supervisor"]','https://github.com/vippr90/ma-ai-agent-runtime','MIT','{"id":"context.snapshot","version":"1.0.0","title":"Context Snapshot","description":"Combine a bounded memory lookup with the current UTC timestamp.","roles":["supervisor","researcher","analyst"],"input":"query","steps":[{"tool":"memory.search","input":"query"},{"tool":"system.time","input":"empty"}]}','1712e5d134dc215f25be6eb05fc7e077ea2056fa2860ab4f18be868a42f851d7','approved','system','system','Built-in static skill; code-pinned manifest.','2026-12-18T00:00:00.000Z','2026-12-18T00:00:00.000Z');
