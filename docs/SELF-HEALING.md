# MA Core Self-Healing

The first self-healing milestone is a scheduled, bounded reconciliation pass in the existing Cloud Worker. It uses the existing D1 binding and introduces no new resource, migration, dependency, provider call, or paid service.

## Safe repairs

1. A task step marked `running` while its parent task is already terminal (`completed`, `failed`, `blocked`, or `cancelled`) is marked `failed` with the stable code `WORKER_INTERRUPTED`. A terminal parent cannot have a live worker.
2. Lease metadata is cleared from tasks that are not `running`. Those tasks cannot legitimately own an active execution lease.

Repairs are performed in one D1 batch and are bounded to at most 25 rows per category per scheduled pass (hard cap 100). The operation is idempotent.

## Deliberately not automated

- No retry of failed AI/provider calls: retrying could incur provider usage or cost.
- No replay of external tool actions or uncertain side effects.
- No automatic reactivation of suspended agents or credential changes.
- No deletion, schema migration, result rewriting, or memory modification.
- Expired leases on `running` tasks continue to use the existing lease-token fencing and scheduler recovery path.

An administrator can trigger the same bounded reconciliation with `POST /api/system/self-healing` using the existing `MA_ADMIN_TOKEN`. The scheduled pass runs automatically after the existing task scheduler check. The endpoint returns aggregate repair counts only.
