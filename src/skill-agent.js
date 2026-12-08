/**
 * Safe adapter between MA-AI Skill Registry and Agent Runtime.
 *
 * Skill package entrypoints are NEVER imported or evaluated here. Execution is
 * possible only through an explicitly injected, host-controlled executor.
 */

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireSkillId(value) {
  if (typeof value !== "string" || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(value)) {
    throw new TypeError("A valid skillId is required");
  }
  return value;
}

function executorMap(executors) {
  if (executors instanceof Map) return new Map(executors);
  if (!isRecord(executors)) throw new TypeError("executors must be a Map or plain object");
  return new Map(Object.entries(executors));
}

function assertRegistry(registry) {
  for (const method of ["list", "get", "verify", "evaluate"]) {
    if (typeof registry?.[method] !== "function") {
      throw new TypeError(`registry.${method}() is required`);
    }
  }
}

/**
 * Register read/inspect/invoke tools against an Agent Runtime ToolRegistry.
 *
 * The registry is dependency-injected to avoid coupling this package to a
 * particular install path or requiring the Skill Registry to be published.
 * Executors are trusted host functions keyed by Skill ID; they are not loaded
 * from the Skill package.
 */
export function registerSkillAgentTools({ tools, registry, executors = {}, catalogProvider } = {}) {
  if (!tools || typeof tools.register !== "function") {
    throw new TypeError("A compatible ToolRegistry is required");
  }
  assertRegistry(registry);
  const trustedExecutors = executorMap(executors);

  tools.register({
    name: "ma.skills.list",
    description: "List installed MA Skills and their enablement state. Does not execute Skill code.",
    inputSchema: { type: "object", additionalProperties: false },
    execute: async () => registry.list()
  });

  tools.register({
    name: "ma.skills.inspect",
    description: "Inspect an installed Skill, verify its digest, and obtain a static heuristic report. Does not execute Skill code.",
    inputSchema: {
      type: "object",
      required: ["skillId"],
      properties: { skillId: { type: "string" } },
      additionalProperties: false
    },
    execute: async ({ skillId } = {}) => {
      const id = requireSkillId(skillId);
      const item = await registry.get(id);
      if (!item) return { found: false, skillId: id };
      const [integrity, evaluation] = await Promise.all([
        registry.verify(id),
        registry.evaluate(id)
      ]);
      const provenance = typeof registry.getProvenance === "function"
        ? await registry.getProvenance(id)
        : { status: "unavailable" };
      return {
        found: true,
        skill: item.manifest,
        enabled: item.enabled === true,
        trustedAt: item.trustedAt ?? null,
        integrity,
        evaluation,
        provenance
      };
    }
  });

  if (catalogProvider !== undefined) {
    if (!catalogProvider || typeof catalogProvider.load !== "function" ||
        typeof catalogProvider.findUpdates !== "function") {
      throw new TypeError("catalogProvider must provide load() and findUpdates(catalog, installedSkills)");
    }
    tools.register({
      name: "ma.skills.catalog.list",
      description: "List validated remote Skill catalog metadata. Does not download or execute packages.",
      inputSchema: { type: "object", additionalProperties: false },
      execute: async () => {
        const catalog = await catalogProvider.load();
        if (!catalog || catalog.schemaVersion !== 1 || !Array.isArray(catalog.entries)) {
          throw new Error("Catalog provider returned an invalid or unvalidated catalog");
        }
        return {
          sourceUrl: catalog.sourceUrl ?? null,
          fetchedAt: catalog.fetchedAt ?? null,
          count: catalog.entries.length,
          entries: catalog.entries
        };
      }
    });
    tools.register({
      name: "ma.skills.catalog.updates",
      description: "Compare validated remote catalog metadata with installed Skills. Never installs updates.",
      inputSchema: { type: "object", additionalProperties: false },
      execute: async () => {
        const [catalog, installed] = await Promise.all([
          catalogProvider.load(),
          registry.list()
        ]);
        if (!catalog || catalog.schemaVersion !== 1 || !Array.isArray(catalog.entries)) {
          throw new Error("Catalog provider returned an invalid or unvalidated catalog");
        }
        const updates = await catalogProvider.findUpdates(catalog, installed);
        if (!Array.isArray(updates)) throw new Error("Catalog provider returned an invalid update list");
        return { count: updates.length, updates };
      }
    });
      });
    if (typeof catalogProvider.install === "function") {
      tools.register({
        name: "ma.skills.catalog.install",
        description: "Install a specific trusted, signed catalog Skill after Agent Runtime policy approval. The installed Skill remains disabled.",
        inputSchema: {
          type: "object",
          required: ["skillId", "version"],
          properties: {
            skillId: { type: "string" },
            version: { type: "string" }
          },
          additionalProperties: false
        },
        execute: async ({ skillId, version } = {}) => {
          const id = requireSkillId(skillId);
          if (typeof version !== "string" || !version.trim()) throw new TypeError("An exact Skill version is required");
          const catalog = await catalogProvider.load();
          if (!catalog || catalog.schemaVersion !== 1 || !Array.isArray(catalog.entries)) {
            throw new Error("Catalog provider returned an invalid or unvalidated catalog");
          }
          const entry = catalog.entries.find(candidate => candidate.id === id && candidate.version === version);
          if (!entry) throw new Error(`Skill version is not present in the validated catalog: ${id}@${version}`);
          if (entry.publisher?.status !== "verified-metadata" || entry.publisher?.valid !== true) {
            throw new Error("Catalog Skill does not have a verified trusted publisher attestation");
          }
          if (await registry.get(id)) throw new Error(`Skill is already installed; use the catalog update workflow: ${id}`);
          await catalogProvider.install(entry);
          const installed = await registry.get(id);
          if (!installed || installed.version !== version || installed.enabled === true) {
            throw new Error("Catalog installer did not produce the expected disabled Registry installation");
          }
          return {
            installed: true,
            enabled: false,
            id,
            version,
            digest: installed.digest,
            publisher: entry.publisher
          };
        }
      });
    }
    if (typeof catalogProvider.update === "function") {
      tools.register({
        name: "ma.skills.catalog.update",
        description: "Update an installed Skill to an exact trusted signed catalog version after Agent Runtime approval. The updated Skill remains disabled and requires fresh trust.",
        inputSchema: {
          type: "object",
          required: ["skillId", "version", "expectedCurrentDigest"],
          properties: {
            skillId: { type: "string" },
            version: { type: "string" },
            expectedCurrentDigest: { type: "string" },
            acceptFindings: { type: "boolean" }
          },
          additionalProperties: false
        },
        execute: async ({ skillId, version, expectedCurrentDigest, acceptFindings = false } = {}) => {
          const id = requireSkillId(skillId);
          if (typeof version !== "string" || !version.trim()) throw new TypeError("An exact target Skill version is required");
          if (typeof expectedCurrentDigest !== "string" || !/^[a-f0-9]{64}$/.test(expectedCurrentDigest)) {
            throw new TypeError("A reviewed expectedCurrentDigest is required");
          }
          if (typeof acceptFindings !== "boolean") throw new TypeError("acceptFindings must be a boolean");
          const current = await registry.get(id);
          if (!current) throw new Error(`Skill is not installed: ${id}`);
          if (current.digest !== expectedCurrentDigest) {
            throw new Error("Installed Skill digest changed; refresh inspection and request approval again");
          }
          const catalog = await catalogProvider.load();
          if (!catalog || catalog.schemaVersion !== 1 || !Array.isArray(catalog.entries)) {
            throw new Error("Catalog provider returned an invalid or unvalidated catalog");
          }
          const entry = catalog.entries.find(candidate => candidate.id === id && candidate.version === version);
          if (!entry) throw new Error(`Exact Skill version is not present in the validated catalog: ${id}@${version}`);
          if (entry.publisher?.status !== "verified-metadata" || entry.publisher?.valid !== true) {
            throw new Error("Catalog Skill does not have a verified trusted publisher attestation");
          }
          const candidates = await catalogProvider.findUpdates(catalog, [{
            id,
            version: current.version
          }]);
          if (!Array.isArray(candidates) || !candidates.some(candidate =>
            candidate.id === id && candidate.availableVersion === version && candidate.publisherVerified === true
          )) {
            throw new Error("Catalog does not declare this as a newer trusted update for the installed Skill");
          }
          const result = await catalogProvider.update(entry, {
            expectedCurrentDigest,
            acceptFindings
          });
          const updated = await registry.get(id);
          if (!updated || updated.version !== version || updated.enabled === true) {
            throw new Error("Catalog updater did not produce the expected disabled Registry version");
          }
          return {
            updated: true,
            enabled: false,
            id,
            previousVersion: current.version,
            version,
            digest: updated.digest,
            publisher: entry.publisher,
            updateResult: result
          };
        }
      });
    }
  }

  tools.register({
    name: "ma.skills.invoke",
    description: "Invoke a previously enabled Skill through a trusted host-provided executor after integrity and static checks.",
    inputSchema: {
      type: "object",
      required: ["skillId"],
      properties: {
        skillId: { type: "string" },
        input: { type: "object" }
      },
      additionalProperties: false
    },
    execute: async ({ skillId, input = {} } = {}, context = {}) => {
      const id = requireSkillId(skillId);
      if (!isRecord(input)) throw new TypeError("Skill input must be a plain object");
      const item = await registry.get(id);
      if (!item) throw new Error(`Skill is not installed: ${id}`);
      if (item.enabled !== true || !item.trustedAt) {
        throw new Error(`Skill is not explicitly trusted and enabled: ${id}`);
      }

      const executor = trustedExecutors.get(id);
      if (typeof executor !== "function") {
        throw new Error(`No trusted host executor is registered for Skill: ${id}`);
      }

      const integrity = await registry.verify(id);
      if (integrity.valid !== true || integrity.actual !== item.digest) {
        throw new Error(`Skill integrity verification failed: ${id}`);
      }

      const evaluation = await registry.evaluate(id);
      const provenance = typeof registry.getProvenance === "function"
        ? await registry.getProvenance(id)
        : null;
      if (provenance?.status === "recorded" && (
        provenance.provenanceMatchesCurrent !== true ||
        provenance.trust?.trustMatchesCurrent !== true
      )) {
        throw new Error(`Recorded Skill provenance or trust receipt does not match current installed bytes: ${id}`);
      }
      if (evaluation.verdict === "blocked") {
        throw new Error(`Static evaluation blocked Skill invocation: ${id}`);
      }
      if (!["no-known-indicators", "review-required"].includes(evaluation.verdict)) {
        throw new Error(`Unknown static evaluation verdict; refusing invocation: ${id}`);
      }

      // The Skill's own entry file is never imported. Only this host-supplied
      // executor runs, under the host process's permissions.
      const output = await executor(input, {
        taskId: context.taskId,
        skillId: id,
        manifest: item.manifest,
        digest: integrity.actual,
        evaluation
      });
      return {
        skillId: id,
        digest: integrity.actual,
        evaluationVerdict: evaluation.verdict,
        provenanceStatus: provenance?.status ?? "unavailable",
        output
      };
    }
  });

  return {
    toolNames: ["ma.skills.list", "ma.skills.inspect", "ma.skills.invoke"]
  };
}
