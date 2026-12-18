const evaluatorUrl = process.argv[2];
const maxOutputBytes = Number(process.argv[3]);

async function main() {
  if (!evaluatorUrl || !evaluatorUrl.startsWith("file:")) throw new TypeError("A file URL for the trusted evaluator module is required");
  if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1) throw new TypeError("A valid output byte limit is required");
  const module = await import(evaluatorUrl);
  const evaluate = module.evaluate ?? module.default?.evaluate ?? module.default;
  if (typeof evaluate !== "function") throw new TypeError("Evaluator module must export evaluate(payload) or a default function");

  process.once("message", async message => {
    try {
      if (!message || !Object.hasOwn(message, "payload")) throw new TypeError("Missing policy payload");
      const value = await evaluate(message.payload);
      const serialized = JSON.stringify(value);
      if (serialized === undefined) throw new TypeError("Policy evaluator output must be JSON-serializable");
      if (Buffer.byteLength(serialized, "utf8") > maxOutputBytes) throw new RangeError("Policy evaluator output exceeds maxOutputBytes");
      if (process.connected) process.send({ ok: true, serialized }, () => process.disconnect());
    } catch (error) {
      if (process.connected) process.send({ ok: false, error: String(error?.message ?? "Policy evaluator failed").slice(0, 4096) }, () => process.disconnect());
    }
  });
}

main().catch(error => {
  if (process.connected) process.send({ ok: false, error: String(error?.message ?? "Unable to load policy evaluator").slice(0, 4096) }, () => process.disconnect());
  else process.exitCode = 1;
});
