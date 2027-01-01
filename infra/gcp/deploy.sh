#!/usr/bin/env bash
# Deploys both services from images built by cloudbuild.yaml.
# Usage: infra/gcp/deploy.sh <image tag>
set -euo pipefail
TAG="${1:?image tag}"
PROJECT="${GCP_PROJECT:-project-2a57bfec-92ec-4dca-bd4}"
REGION=asia-southeast1
REPO="$REGION-docker.pkg.dev/$PROJECT/newvora"
RUNTIME="newvora-run@$PROJECT.iam.gserviceaccount.com"
DIR="$(cd "$(dirname "$0")" && pwd)"

# Only secrets that hold a value are attached, so an optional one (an unused
# AI provider, say) never blocks a deploy.
secrets() {
  local out=() name
  for name in "$@"; do
    if gcloud secrets versions describe latest --secret "$name" \
      --project "$PROJECT" --format='value(state)' 2>/dev/null | grep -qx ENABLED; then
      out+=("$name=$name:latest")
    fi
  done
  local IFS=,
  echo "${out[*]}"
}

API_SECRETS=$(secrets CRON_SECRET DATABASE_URL SYSTEM_DATABASE_URL \
  LABEL_CODE_MASTER_KEY WEBSITE_ENCRYPTION_KEY WEBSITE_JOB_SECRET \
  DEEPSEEK_API_KEY GEMINI_API_KEY GROQ_API_KEY OPENAI_API_KEY META_API_KEY \
  META_APP_SECRET META_WEBHOOK_VERIFY_TOKEN NEWVORA_UDYAM \
  RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_TOTAL_COUNT RAZORPAY_WEBHOOK_SECRET \
  STOREFRONT_SERVICE_SECRET STOREFRONT_VERCEL_TOKEN)
WEB_SECRETS=$(secrets SESSION_ENCRYPTION_KEY)

gcloud run deploy mba-api --project "$PROJECT" --region "$REGION" \
  --image "$REPO/mba-api:$TAG" --service-account "$RUNTIME" \
  --port 3001 --cpu 1 --memory 1Gi --timeout 300 --concurrency 40 \
  --min-instances 0 --max-instances 4 --cpu-boost --allow-unauthenticated \
  --env-vars-file "$DIR/api.env.yaml" \
  ${API_SECRETS:+--set-secrets "$API_SECRETS"} --quiet

gcloud run deploy mba-web --project "$PROJECT" --region "$REGION" \
  --image "$REPO/mba-web:$TAG" --service-account "$RUNTIME" \
  --port 3000 --cpu 1 --memory 1Gi --timeout 300 --concurrency 60 \
  --min-instances 0 --max-instances 4 --cpu-boost --allow-unauthenticated \
  --env-vars-file "$DIR/web.env.yaml" \
  ${WEB_SECRETS:+--set-secrets "$WEB_SECRETS"} --quiet
