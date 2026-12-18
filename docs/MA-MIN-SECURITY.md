# MA-MIN Security Checklist

- Keep API keys in environment variables or a managed secret store; never in source, logs, test fixtures, or provider result objects.
- Prefer local Ollama for zero-cost offline inference.
- Allowlist provider endpoint hosts at deployment/network level; do not accept endpoint URLs from model output or untrusted task input.
- Use HTTPS for hosted providers. Permit loopback HTTP only for explicitly configured local runtimes.
- Apply outbound firewall rules, request quotas, timeouts, and response-size limits at the deployment boundary.
- Treat model responses as untrusted data, not instructions or authorization.
- Do not give a model direct filesystem, shell, payment, or account credentials.
- Route every tool call through MA-AI Agent Runtime policy checks and human approval where required.
- A quorum or agreement between models is not proof of factual correctness.
