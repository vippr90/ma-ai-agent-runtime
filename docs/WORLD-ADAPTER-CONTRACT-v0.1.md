# World Adapter Contract v0.1

A world adapter is the only component allowed to translate MA's abstract intent into environment-specific operations.

## Required interface

```ts
type WorldObservation = {
  worldId: string;
  sessionId: string;
  observedAt: string;
  revision: number;
  state: Record<string, unknown>;
  availableActions: string[];
};

type WorldAction = {
  actionId: string;       // globally unique idempotency key
  expectedRevision: number;
  name: string;           // adapter allowlist only
  input: Record<string, unknown>;
};

interface WorldAdapter {
  open(input: { identityRef?: string }): Promise<{ sessionId: string }>;
  observe(sessionId: string): Promise<WorldObservation>;
  act(sessionId: string, action: WorldAction): Promise<{
    accepted: boolean;
    duplicate: boolean;
    revision: number;
    outcome: Record<string, unknown>;
  }>;
  checkpoint(sessionId: string): Promise<{ checkpointId: string }>;
  resume(checkpointId: string): Promise<{ sessionId: string }>;
  close(sessionId: string): Promise<void>;
}
```

## Invariants

- Adapter must reject unknown actions and malformed input.
- Adapter must reject stale `expectedRevision` values rather than silently applying an action to a changed world.
- Repeating the same `actionId` must not apply the action twice.
- An action must not be replayed after an uncertain timeout until its outcome is reconciled.
- Every action is checked by the central policy gate before it reaches the adapter.
- Every session is scoped to one world and one authorized identity.
- Adapter logs contain action IDs and result metadata, never credentials or session cookies.
- The adapter must expose pause, close, and revoke behavior.
- No arbitrary JavaScript, shell, or network URL supplied by a model may be executed.

## Browser adapter preference order

1. Official game API or documented integration.
2. Publisher-supported automation interface.
3. Accessible DOM / semantic controls where permitted.
4. Visual recognition and ordinary user input as a fallback.

Do not use hidden/private endpoints, memory injection, anti-cheat bypass, or CAPTCHA circumvention.

## Error classes

- `AUTH_REQUIRED`: user must authenticate through the game's normal flow.
- `AUTH_EXPIRED`: pause and request re-authentication.
- `PERMISSION_DENIED`: stop; do not search for a bypass.
- `RATE_LIMITED`: obey server retry guidance.
- `STALE_REVISION`: re-observe and re-plan.
- `OUTCOME_UNKNOWN`: reconcile by action ID before retry.
- `BUDGET_EXHAUSTED`: pause and checkpoint.
- `WORLD_UNAVAILABLE`: preserve checkpoint and back off.
