# Security Policy

## Reporting a vulnerability

Do not disclose exploitable vulnerabilities in public issues. Contact the repository maintainers privately through the GitHub security advisory feature.

## Security scope

The runtime is a policy gate and orchestration primitive, not a sandbox. Registered tool functions execute with the host process permissions. The current approval object is an application-level signal, not cryptographic identity proof.

## Deployment guidance

- Register only trusted tool implementations.
- Apply least privilege to the process hosting tools.
- Authenticate and authorize approvers in the calling application.
- Validate tool inputs at the integration boundary.
- Add timeouts, cancellation, durable audit storage, and process isolation before production use.
- Keep secrets out of source control and logs.
