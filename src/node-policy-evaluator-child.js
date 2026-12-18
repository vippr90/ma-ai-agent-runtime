const evaluatorUrl = process.argv[2];

async function main() {
  if (!evaluatorUrl || !evaluatorUrl.startsWith("file:")) {
    throw new TypeError("A file URL for the trusted evaluator module is required");
  }
  const module = await import(evaluatorUrl);
  const evaluate = module.evaluate ?? module.default?.evaluate ?? module.default;
  if (typeof evaluate !== "function") {
    throw new TypeError("Evaluator module must export evaluate(payload) or a default function");
  }

  process.once("message", async message => {
    try {
      if (!message || !Object.hasOwn(message, "payload")) throw new TypeError("Missing policy payload");
      const value = await evaluate(message.payload);
      if (!process.connected) return;
      process.send({ ok: true, value }, () => process.disconnect());
    } catch (error) {
      if (!process.connected) return;
      process.send({ ok: false, error: error?.message ?? "Policy evaluator failed" }, () => process.disconnect());
    }
  });
}

main().catch(error => {
  if (process.connected) {
    process.send({ ok: false, error: error?.message ?? "Unable to load policy evaluator" }, () => process.disconnect());
  } else {
    process.exitCode = 1;
  }
});
