#!/usr/bin/env bash
# One-time Google Cloud setup for Newvora. Run in Cloud Shell of the project.
# Safe to run again: existing resources are kept.
set -uo pipefail
PROJECT=project-2a57bfec-92ec-4dca-bd4
NUMBER=907089887298
REGION=asia-southeast1
REPO_GH=riya782007/mba
gcloud config set project "$PROJECT"

gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  cloudbuild.googleapis.com secretmanager.googleapis.com \
  cloudscheduler.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  aiplatform.googleapis.com storage.googleapis.com

gcloud artifacts repositories create newvora --repository-format=docker \
  --location="$REGION" --description="Newvora images" 2>/dev/null || true
gcloud storage buckets create "gs://$PROJECT-build-src" --location="$REGION" \
  --uniform-bucket-level-access 2>/dev/null || true

RUN="newvora-run@$PROJECT.iam.gserviceaccount.com"
DEPLOY="newvora-deploy@$PROJECT.iam.gserviceaccount.com"
gcloud iam service-accounts create newvora-run \
  --display-name="Newvora services (Cloud Run)" 2>/dev/null || true
gcloud iam service-accounts create newvora-deploy \
  --display-name="Newvora deploys (GitHub main only)" 2>/dev/null || true
sleep 10

# The running services: Gemini through Vertex AI, and their own secrets.
for role in roles/aiplatform.user roles/secretmanager.secretAccessor; do
  gcloud projects add-iam-policy-binding "$PROJECT" --condition=None \
    --member="serviceAccount:$RUN" --role="$role" --quiet >/dev/null
done
# The deployer: builds, pushes, deploys and reads which secrets exist.
for role in roles/cloudbuild.builds.editor roles/logging.logWriter roles/run.admin \
  roles/serviceusage.serviceUsageConsumer roles/secretmanager.viewer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --condition=None \
    --member="serviceAccount:$DEPLOY" --role="$role" --quiet >/dev/null
done
gcloud artifacts repositories add-iam-policy-binding newvora --location="$REGION" \
  --member="serviceAccount:$DEPLOY" --role=roles/artifactregistry.writer --quiet >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://$PROJECT-build-src" \
  --member="serviceAccount:$DEPLOY" --role=roles/storage.objectAdmin >/dev/null
for sa in "$RUN" "$DEPLOY"; do
  gcloud iam service-accounts add-iam-policy-binding "$sa" \
    --member="serviceAccount:$DEPLOY" --role=roles/iam.serviceAccountUser --quiet >/dev/null
done

# GitHub Actions on main of riya782007/mba may act as the deployer. No key.
gcloud iam workload-identity-pools create github --location=global \
  --display-name="GitHub Actions" 2>/dev/null || true
gcloud iam workload-identity-pools providers create-oidc github --location=global \
  --workload-identity-pool=github --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository=='$REPO_GH' && assertion.ref=='refs/heads/main'" \
  2>/dev/null || true
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO_GH" \
  --quiet >/dev/null

# Empty secret boxes, so their names are exact. Values are added by the owner.
for s in CRON_SECRET DATABASE_URL SYSTEM_DATABASE_URL LABEL_CODE_MASTER_KEY \
  WEBSITE_ENCRYPTION_KEY WEBSITE_JOB_SECRET SESSION_ENCRYPTION_KEY \
  DEEPSEEK_API_KEY GEMINI_API_KEY GROQ_API_KEY OPENAI_API_KEY META_API_KEY \
  META_APP_SECRET META_WEBHOOK_VERIFY_TOKEN NEWVORA_UDYAM RAZORPAY_KEY_ID \
  RAZORPAY_KEY_SECRET RAZORPAY_TOTAL_COUNT RAZORPAY_WEBHOOK_SECRET \
  STOREFRONT_SERVICE_SECRET STOREFRONT_VERCEL_TOKEN; do
  gcloud secrets create "$s" --replication-policy=automatic 2>/dev/null || true
done

echo "newvora-run unique id (for the AWS role): $(gcloud iam service-accounts describe "$RUN" --format='value(uniqueId)')"
echo SETUP-DONE
