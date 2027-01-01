# Newvora on Google Cloud Run

Project `project-2a57bfec-92ec-4dca-bd4` (number 907089887298), region
`asia-southeast1` (Singapore, next to the Neon database in aws-ap-southeast-1).

| Piece                       | What it is                                                     |
| --------------------------- | -------------------------------------------------------------- |
| `mba-api`, `mba-web`        | Cloud Run services, running as `newvora-run`                   |
| Artifact Registry `newvora` | Images, tagged with the commit SHA                             |
| `newvora-deploy`            | Used only by GitHub Actions on `main` (keyless, pool `github`) |
| Secret Manager              | Every secret; values are added by the owner, never by tools    |
| AWS role `newvora-cloudrun` | Files bucket and Bedrock; trusts `newvora-run`'s Google token  |

Nothing stores a key: GitHub → Google, Cloud Run → AWS and Cloud Run → Vertex AI
all use short-lived identity tokens.

## Releases

`.github/workflows/deploy.yml` runs CI on every push to `main`, then
`release-gcp.yml`: Cloud Build builds both images (`cloudbuild.yaml`) and
`deploy.sh` deploys them with `api.env.yaml` / `web.env.yaml` and whichever
secrets hold a value. The job is skipped until these GitHub repository
variables exist: `GCP_PROJECT`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_ACCOUNT`.

## One-time setup

1. Run `setup.sh` in Cloud Shell of the project.
2. Owner adds a value to each secret in Secret Manager (Security → Secret
   Manager → the secret → New version). Optional AI keys may stay empty.
3. Set the three GitHub variables; push to `main`.

## Switch-over (only with the owner's yes)

1. Set `WEB_ORIGIN: https://newvora.in` in `web.env.yaml`.
2. Map `newvora.in` to `mba-web` (Cloud Run → Domain mappings) and update DNS.
3. Point the Razorpay and Meta webhooks at the `mba-api` address.
4. Keep Vercel running for a few days as a fallback.
