import test from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { promises as fs, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const siblingRegistryPath = path.resolve(testDirectory, "../../ma-ai-skill-registry/src/index.js");
const ciRegistryPath = path.resolve(testDirectory, "../ma-ai-skill-registry/src/index.js");
const registryPath = existsSync(siblingRegistryPath) ? siblingRegistryPath : ciRegistryPath;
const {
  SkillRegistry,
  TrustStore,
  createCatalogEntry,
  createCatalogDocument,
  fetchRemoteCatalog,
  findCatalogUpdates,
  downloadAndUpdateCatalogSkill
} = await import(pathToFileURL(registryPath).href);
import { AgentRuntime, ToolRegistry, PolicyEngine, registerSkillAgentTools } from "../src/index.js";


function tarHeader(name, size) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  const octal = (value, offset, length) => header.write(value.toString(8).padStart(length - 1, "0") + "\0", offset, length, "ascii");
  octal(0o644, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(0, 136, 12);
  header.fill(0x20, 148, 156);
  header[156] = "0".charCodeAt(0);
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return header;
}
function tarFile(name, value) {
  const data = Buffer.from(value);
  const padding = Buffer.alloc((512 - data.length % 512) % 512);
  return Buffer.concat([tarHeader(name, data.length), data, padding]);
}
function tarGzip(manifestText, skillText) {
  return gzipSync(Buffer.concat([
    tarFile("skill.json", manifestText),
    tarFile("SKILL.md", skillText),
    Buffer.alloc(1024)
  ]));
}
\nasync function makeFixture(t, skillText = "# Demo Skill\n\nA harmless test capability.\n") {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ma-e2e-"));
  const source = path.join(base, "source");
  const root = path.join(base, "registry");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "skill.json"), JSON.stringify({
    schemaVersion: 1,
    id: "ma.test.demo",
    name: "Demo Skill",
    version: "1.0.0",
    description: "A harmless integration fixture",
    author: "MA Test",
    license: "MIT",
    entry: "SKILL.md",
    runtime: { name: "ma-ai", version: "*" },
    capabilities: [],
    permissions: [],
    tags: ["test"]
  }, null, 2));
  await fs.writeFile(path.join(source, "SKILL.md"), skillText);
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  return { base, source, root, registry: new SkillRegistry(root) };
}

test("real Registry install -> review/enable -> Runtime approval -> host executor", async t => {
  const { source, registry } = await makeFixture(t);
  const installed = await registry.install(source);
  assert.equal(installed.enabled, false);

  const review = await registry.evaluate(installed.id);
  assert.equal(review.verdict, "no-known-indicators");

  const enabled = await registry.enable(installed.id, {
    trust: true,
    expectedDigest: installed.digest
  });
  assert.equal(enabled.enabled, true);
  const trustedRecord = await registry.getProvenance(installed.id);
  assert.equal(trustedRecord.provenanceMatchesCurrent, true);
  assert.equal(trustedRecord.trust.trustMatchesCurrent, true);

  const calls = [];
  const tools = new ToolRegistry();
  registerSkillAgentTools({
    tools,
    registry,
    executors: {
      "ma.test.demo": async (input, context) => {
        calls.push({ input, context });
        return { accepted: input.message === "hello", executor: "host-controlled" };
      }
    }
  });

  const runtime = new AgentRuntime({
    tools,
    policy: new PolicyEngine({
      mode: "restricted",
      allow: ["ma.skills.list", "ma.skills.inspect", "ma.skills.invoke"],
      requireApprovalFor: ["ma.skills.invoke"]
    })
  });

  const inspected = await tools.get("ma.skills.inspect").execute({ skillId: installed.id });
  assert.equal(inspected.provenance.status, "recorded");
  assert.equal(inspected.provenance.trust.trustMatchesCurrent, true);

  const pending = await runtime.run({
    taskId: "real-registry-e2e",
    steps: [{
      tool: "ma.skills.invoke",
      input: { skillId: "ma.test.demo", input: { message: "hello" } }
    }]
  });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(calls.length, 0);

  const completed = await runtime.resume("real-registry-e2e", {
    taskId: "real-registry-e2e",
    toolName: "ma.skills.invoke",
    approved: true
  });
  assert.equal(completed.status, "completed");
  assert.equal(completed.results[0].output.provenanceStatus, "recorded");
  assert.deepEqual(completed.results[0].output.output, {
    accepted: true,
    executor: "host-controlled"
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].context.skillId, "ma.test.demo");
  assert.equal((await registry.verify(installed.id)).valid, true);
});

test("real Registry refuses invocation before explicit enablement", async t => {
  const { source, registry } = await makeFixture(t);
  const installed = await registry.install(source);
  const tools = new ToolRegistry();
  registerSkillAgentTools({
    tools,
    registry,
    executors: { "ma.test.demo": async () => ({ shouldNotRun: true }) }
  });

  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: installed.id }),
    /not explicitly trusted and enabled/
  );
});

test("real Registry digest detects tampering before host executor runs", async t => {
  const { source, root, registry } = await makeFixture(t);
  const installed = await registry.install(source);
  await registry.enable(installed.id, { trust: true, expectedDigest: installed.digest });
  await fs.appendFile(path.join(root, installed.id, "SKILL.md"), "\nchanged after review\n");

  let invoked = false;
  const tools = new ToolRegistry();
  registerSkillAgentTools({
    tools,
    registry,
    executors: { "ma.test.demo": async () => { invoked = true; } }
  });

  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: installed.id }),
    /integrity verification failed/
  );
  assert.equal(invoked, false);
});


test("real Registry catalog signature -> Runtime catalog discovery and update check", async t => {
  const { source, registry } = await makeFixture(t);
  await registry.install(source);

  const publisherDir = path.join(path.dirname(source), "publisher-skill");
  await fs.mkdir(publisherDir);
  await fs.writeFile(path.join(publisherDir, "skill.json"), JSON.stringify({
    schemaVersion: 1,
    id: "ma.test.demo",
    name: "Demo Skill",
    version: "1.1.0",
    description: "A newer signed catalog version",
    author: "MA Test",
    license: "MIT",
    entry: "SKILL.md",
    runtime: { name: "ma-ai", version: "*" },
    capabilities: [],
    permissions: [],
    tags: ["test"]
  }, null, 2));
  await fs.writeFile(path.join(publisherDir, "SKILL.md"), "# Demo Skill v1.1.0\n");

  const pair = generateKeyPairSync("ed25519");
  const trustStore = new TrustStore().addKey({ keyId: "ma-ci-publisher", publicKey: pair.publicKey });
  const entry = await createCatalogEntry({
    skillDirectory: publisherDir,
    packageUrl: "https://raw.githubusercontent.com/example/skills/main/demo-v1.1.0.zip",
    keyId: "ma-ci-publisher",
    privateKey: pair.privateKey,
    issuedAt: "2026-12-08T00:00:00.000Z"
  });
  const document = createCatalogDocument([entry]);
  const provider = {
    load: () => fetchRemoteCatalog("https://raw.githubusercontent.com/example/catalog/main/index.json", {
      trustStore,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(document)
      })
    }),
    findUpdates: findCatalogUpdates
  };

  const tools = new ToolRegistry();
  registerSkillAgentTools({ tools, registry, catalogProvider: provider });
  const listed = await tools.get("ma.skills.catalog.list").execute();
  assert.equal(listed.entries[0].publisher.status, "verified-metadata");

  const updates = await tools.get("ma.skills.catalog.updates").execute();
  assert.equal(updates.count, 1);
  assert.equal(updates.updates[0].currentVersion, "1.0.0");
  assert.equal(updates.updates[0].availableVersion, "1.1.0");
  assert.equal(updates.updates[0].publisherVerified, true);

  const installed = await registry.list();
  assert.equal(installed.length, 1);
  assert.equal(installed[0].version, "1.0.0");
});


test("real signed catalog install waits for policy approval and leaves Skill disabled", async t => {
  const { registry } = await makeFixture(t);
  const publisherDir = path.join(path.dirname(registry.root), "catalog-install-source");
  await fs.mkdir(publisherDir);
  await fs.writeFile(path.join(publisherDir, "skill.json"), JSON.stringify({
    schemaVersion: 1,
    id: "ma.catalog.new",
    name: "Catalog Install",
    version: "1.2.0",
    description: "A signed install integration fixture",
    author: "MA Test",
    license: "MIT",
    entry: "SKILL.md",
    runtime: { name: "ma-ai", version: "*" },
    capabilities: [],
    permissions: [],
    tags: ["integration"]
  }, null, 2));
  await fs.writeFile(path.join(publisherDir, "SKILL.md"), "# Signed catalog install\n");

  const pair = generateKeyPairSync("ed25519");
  const trustStore = new TrustStore().addKey({ keyId: "ma-install-publisher", publicKey: pair.publicKey });
  const entry = await createCatalogEntry({
    skillDirectory: publisherDir,
    packageUrl: "https://raw.githubusercontent.com/example/skills/main/catalog-install.tar.gz",
    keyId: "ma-install-publisher",
    privateKey: pair.privateKey,
    issuedAt: "2026-12-08T00:00:00.000Z"
  });
  const document = createCatalogDocument([entry]);
  const provider = {
    load: () => fetchRemoteCatalog("https://raw.githubusercontent.com/example/catalog/main/index.json", {
      trustStore,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(document)
      })
    }),
    findUpdates: findCatalogUpdates,
    async install(catalogEntry) {
      assert.equal(catalogEntry.id, "ma.catalog.new");
      return registry.install(publisherDir, { attestation: catalogEntry.attestation, trustStore });
    }
  };

  let installCalls = 0;
  const originalInstall = provider.install;
  provider.install = async catalogEntry => {
    installCalls++;
    return originalInstall(catalogEntry);
  };

  const tools = new ToolRegistry();
  registerSkillAgentTools({ tools, registry, catalogProvider: provider });
  const runtime = new AgentRuntime({
    tools,
    policy: new PolicyEngine({
      mode: "restricted",
      allow: ["ma.skills.catalog.list", "ma.skills.catalog.updates", "ma.skills.catalog.install"],
      requireApprovalFor: ["ma.skills.catalog.install"]
    })
  });

  const pending = await runtime.run({
    taskId: "catalog-install-approval",
    steps: [{
      tool: "ma.skills.catalog.install",
      input: { skillId: "ma.catalog.new", version: "1.2.0" }
    }]
  });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(installCalls, 0);
  assert.equal(await registry.get("ma.catalog.new"), null);

  const completed = await runtime.resume("catalog-install-approval", {
    taskId: "catalog-install-approval",
    toolName: "ma.skills.catalog.install",
    approved: true
  });
  assert.equal(completed.status, "completed");
  assert.equal(completed.results[0].output.installed, true);
  assert.equal(completed.results[0].output.enabled, false);
  assert.equal(installCalls, 1);
  const installed = await registry.get("ma.catalog.new");
  assert.equal(installed.enabled, false);
  assert.equal(installed.provenance.publisherAttestation.status, "verified-at-install");
});


test("signed catalog update waits for Agent Runtime approval and revokes old trust", async t => {
  const { source, registry } = await makeFixture(t);
  const installed = await registry.install(source);
  await registry.enable(installed.id, { trust: true, expectedDigest: installed.digest });

  const publisherDir = path.join(path.dirname(source), "publisher-update");
  await fs.mkdir(publisherDir);
  const manifestText = JSON.stringify({
    schemaVersion: 1,
    id: "ma.test.demo",
    name: "Demo Skill",
    version: "1.1.0",
    description: "A newer signed catalog version",
    author: "MA Test",
    license: "MIT",
    entry: "SKILL.md",
    runtime: { name: "ma-ai", version: "*" },
    capabilities: [],
    permissions: [],
    tags: ["test"]
  }, null, 2);
  const skillText = "# Demo Skill v1.1.0\\n";
  await fs.writeFile(path.join(publisherDir, "skill.json"), manifestText);
  await fs.writeFile(path.join(publisherDir, "SKILL.md"), skillText);

  const pair = generateKeyPairSync("ed25519");
  const trustStore = new TrustStore().addKey({ keyId: "ma-update-publisher", publicKey: pair.publicKey });
  const entry = await createCatalogEntry({
    skillDirectory: publisherDir,
    packageUrl: "https://raw.githubusercontent.com/example/skills/main/demo-v1.1.0.tar.gz",
    keyId: "ma-update-publisher",
    privateKey: pair.privateKey,
    issuedAt: "2026-12-08T00:00:00.000Z"
  });
  const document = createCatalogDocument([entry]);
  const archive = tarGzip(manifestText, skillText);
  let updateCalls = 0;
  const provider = {
    load: () => fetchRemoteCatalog("https://raw.githubusercontent.com/example/catalog/main/index.json", {
      trustStore,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(document)
      })
    }),
    findUpdates: findCatalogUpdates,
    async update(catalogEntry, options) {
      updateCalls++;
      return downloadAndUpdateCatalogSkill({
        registry,
        entry: catalogEntry,
        trustStore,
        expectedCurrentDigest: options.expectedCurrentDigest,
        acceptFindings: options.acceptFindings,
        fetchImpl: async () => new Response(archive)
      });
    }
  };

  const tools = new ToolRegistry();
  registerSkillAgentTools({ tools, registry, catalogProvider: provider });
  const runtime = new AgentRuntime({
    tools,
    policy: new PolicyEngine({
      mode: "restricted",
      allow: ["ma.skills.catalog.list", "ma.skills.catalog.updates", "ma.skills.catalog.update"],
      requireApprovalFor: ["ma.skills.catalog.update"]
    })
  });

  const pending = await runtime.run({
    taskId: "catalog-update-approval",
    steps: [{
      tool: "ma.skills.catalog.update",
      input: {
        skillId: installed.id,
        version: "1.1.0",
        expectedCurrentDigest: installed.digest
      }
    }]
  });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(updateCalls, 0);
  assert.equal((await registry.get(installed.id)).version, "1.0.0");

  const completed = await runtime.resume("catalog-update-approval", {
    taskId: "catalog-update-approval",
    toolName: "ma.skills.catalog.update",
    approved: true
  });
  assert.equal(completed.status, "completed");
  assert.equal(completed.results[0].output.updated, true);
  assert.equal(completed.results[0].output.enabled, false);
  assert.equal(updateCalls, 1);

  const updated = await registry.get(installed.id);
  assert.equal(updated.version, "1.1.0");
  assert.equal(updated.enabled, false);
  assert.equal(updated.trustedAt, null);
  assert.equal(updated.trustHistory.length, 1);
  const provenance = await registry.getProvenance(installed.id);
  assert.equal(provenance.provenanceMatchesCurrent, true);
  assert.equal(provenance.trust.trustMatchesCurrent, false);
});
