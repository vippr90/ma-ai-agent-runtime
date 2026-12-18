# MA-PhoneBridge Cloud 2.0 — Architecture Decision

**Decision:** ADB is removed from the production architecture. No ADB-over-USB, ADB-over-Wi-Fi, Wireless Debugging, pairing workflow, PC relay, or inbound phone connection is required.

## Components

1. MA Core / MA-MIN is the policy and intelligence layer.
2. A dedicated Cloudflare Worker authenticates callers, validates commands, enforces explicit approval, and brokers device tasks.
3. D1 stores device identity metadata, SHA-256 token hashes, commands, lifecycle state, and audit events.
4. Android MA Phone Agent initiates outbound HTTPS connections and performs only allowlisted actions through Android-native APIs.
5. Result validation reconciles command completion with the device's response.

## Security invariants

- Device credentials are high entropy, shown once, and stored server-side only as SHA-256 hashes.
- Pairing and admin secrets are Cloudflare Worker secrets, never source code or D1 plaintext.
- Commands are never delivered while awaiting approval.
- Every command is allowlisted and schema-validated.
- Command TTL is bounded to 30–300 seconds.
- Emergency stop pauses the device and cancels queued commands.
- No arbitrary shell, code, URL, or package installation commands.
- No automatic replay after uncertain delivery; command status must be reconciled.
- Android permission prompts and secure OS boundaries remain under user control.

## Delivery strategy

- Phase 1: HTTPS command broker and D1 persistence.
- Phase 2: Android Agent enrollment, heartbeat, polling and acknowledgements.
- Phase 3: Accessibility-based app navigation, touch, swipe, and text entry.
- Phase 4: screen capture/OCR after MediaProjection permission and privacy review.
- Phase 5: integrate MA Core / MA-MIN with scoped credentials and audit.
- Phase 6: test on the user's Samsung S21 FE and verify operation with PC offline.

## Acceptance criteria

- No ADB binaries, services, permissions, or runtime dependencies in the production path.
- Enrollment token never appears in logs and is stored only as a hash on the server.
- Unapproved commands are not returned to the device.
- Revoked/paused devices cannot poll or execute.
- Invalid actions and malformed payloads are rejected.
- Duplicate acknowledgements cannot mutate terminal command states.
- End-to-end tests prove delivery, approval, cancellation, expiry, emergency stop, and result reporting.
