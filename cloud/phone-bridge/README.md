# MA PhoneBridge Cloud — ADB-Free

This is a separate Cloudflare Worker service for cloud-to-Android control. It does not use ADB, USB debugging, Wireless Debugging, a PC relay, or an inbound connection to the phone.

## Architecture

- Cloudflare Worker: authenticated API and command broker.
- D1: device registry, hashed device credentials, queued commands, command results and audit events.
- Android Agent: connects outward over HTTPS and polls for approved commands.
- MA Core / MA-MIN: may submit commands through the admin API after policy checks.

The first transport is HTTPS polling. WebSocket delivery can be added after the basic lifecycle is proven; polling is more compatible with Android background limits and does not require a Durable Object.

## API

- `GET /v1/health`: public service health.
- `POST /v1/devices/enroll`: enroll a device using the pairing secret in `X-MA-Pairing-Secret`; the device token is returned once.
- `GET /v1/admin/devices`: MA Core/admin-only device list.
- `GET /v1/approvals/pending`: separate human-approval credential required; lists pending command details.
- `GET /approval`: lightweight human review page; token is held in session storage and each approval requires a browser confirmation.
- `POST /v1/commands`: admin-only command creation. Commands are held in `awaiting_approval` unless `approved: true` is supplied.
- `POST /v1/commands/:id/approve`: explicitly approve a pending command using the separate human-approval credential; the MA Core admin token cannot approve. The human approval credential is stored separately and must not be provided to MA Core.
- `GET /v1/device/commands`: device-authenticated long-poll request; returns one approved command.
- `POST /v1/device/commands/:id/result`: report completion or failure.
- `POST /v1/admin/devices/:id/stop`: emergency stop; pauses the device and cancels queued commands.

## Allowed command vocabulary

`open_app`, `tap`, `swipe`, `type_text`, `back`, `home`. Screen capture is deferred until a user-authorized MediaProjection flow is implemented.

All command payloads are validated server-side. Every command requires explicit approval before delivery. The API does not accept arbitrary shell commands, URLs, scripts, or package installation instructions.

## D1 setup

Apply `schema.sql` to a dedicated D1 database. Do not point this service at a shared production database until its schema and migration plan have been reviewed.

## Worker secrets

Configure these as Cloudflare Worker secrets; never commit them:

- `MA_PHONE_BRIDGE_ADMIN_TOKEN`: high-entropy token for MA Core/admin callers.
- `MA_PHONE_BRIDGE_PAIRING_SECRET`: high-entropy enrollment gate; rotate after enrolling the phone.
- `MA_PHONE_BRIDGE_APPROVAL_TOKEN`: separate human-held credential for listing and approving pending commands; never give this credential to MA Core.

No API provider keys are required. The service is free-first and makes no paid AI calls.

## Android limitations

The Android Agent must be installed and explicitly enabled by the device owner. Accessibility Service and MediaProjection require user-granted permissions. Android may stop background work or require reauthorization after reboot, permission changes, or OS policy events. The design does not bypass lock-screen protections, biometric prompts, secure windows, or Android permission dialogs.

## Status

Cloudflare Worker ma-phone-bridge is deployed at https://ma-phone-bridge.vippr90.workers.dev, its workers.dev subdomain is enabled, and the dedicated APAC D1 database/schema and both Worker secrets are provisioned. Public health smoke test is running in GitHub Actions. An initial Android debug APK build passed. A revised APK with prefilled Cloud endpoint and a direct Accessibility Settings shortcut is being rebuilt. The Worker now requires a separate human approval secret and exposes a small review page at `/approval`. User permission onboarding, MA Core command integration, and physical-device end-to-end validation remain incomplete.
