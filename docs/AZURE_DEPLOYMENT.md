# Azure backend deployment, recovery and rollback

This template is local documentation and infrastructure-as-code. It does not spend Azure credits or create billable resources until an operator runs a deploy command with explicit authorization.

## Cost estimate (not a bill)

Assumptions for one Ubuntu VM, one Docker Cloud VM, no GPU, no warm pool:

| Item | Estimate |
|---|---|
| `Standard_B2s` compute, 730 h | about USD 30–40 / month, region-dependent |
| 64 GiB Premium OS disk | about USD 10 / month |
| Static public IP | about USD 3–4 / month |
| Egress, backup, hosted model APIs | extra, usage-based |
| First-month ceiling to watch | USD 80 before model spend |

Verify the actual credit program, expiry, region, quota, disk, IP, traffic and backup prices before provisioning. Alert at 25/50/75/90% of the remaining credit allocation. Runtime, concurrency and spend caps stay independent of Azure alerts.

## Validate locally

```powershell
az bicep build --file infra/azure/main.bicep
docker compose --project-directory . -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.cloud.yml config
```

If `az` is unavailable, review the Bicep and parameter example without deploying.

## Deploy (requires explicit authorization)

1. Confirm credits, region and quota.
2. Copy `infra/azure/parameters.example.json` to a private file and insert the SSH public key.
3. Create a resource group.
4. Deploy `infra/azure/main.bicep`.
5. Install Docker, copy the repo, inject secrets from Key Vault or the host secret store.
6. Start Compose with the cloud override.
7. Keep database, Redis, MinIO, VNC and CDP private.

Do not upload `.env`, browser profiles or a private desktop.

## Recovery

1. Fence the cloud scheduler.
2. Restore PostgreSQL and object storage from the last verified backup onto a clean host.
3. Recreate the Cloud VM workspace from the image digest in the checkpoint.
4. Resume from the last durable checkpoint. Do not claim unsynced work was saved.
5. Re-pair local devices. Old actions are not reauthorized.

## Rollback

1. Disable new `cloud_vm` and `auto` placements.
2. Drain or pause leased tasks.
3. Fence the cloud scheduler.
4. Point clients back at the previous local endpoint.
5. Keep read access to existing artifacts.

Local-only Compose remains supported without the cloud override.
