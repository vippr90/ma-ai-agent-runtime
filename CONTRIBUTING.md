# Contributing

Thanks for helping improve MA-AI Agent Runtime.

## Development

- Use Node.js 20 or newer.
- The core intentionally has no third-party runtime dependencies.
- Run the complete test suite with `node --test`.
- Run the demonstration with `node examples/basic-agent.js`.

## Pull requests

1. Explain the behavior or defect being addressed.
2. Add or update tests for every behavior change.
3. Update documentation when public APIs or security behavior changes.
4. Keep provider-specific code outside the core runtime.
5. Never include credentials, tokens, personal data, or production logs.

## Security-sensitive changes

Changes to approval, policy evaluation, tool execution, or audit behavior require explicit tests for both allowed and denied paths.
