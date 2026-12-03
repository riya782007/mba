#!/usr/bin/env bash
set -euo pipefail
: "${GITHUB_SHA:?}" "${AWS_REGION:?}" "${RELEASE_STAGE:?}"
: "${MBA_ORIGIN_DOMAIN:?}" "${MBA_CERTIFICATE_ARN:?}" "${MBA_ORIGIN_PREFIX_LIST:?}"
: "${MBA_HOSTED_ZONE_ID:?}" "${MBA_HOSTED_ZONE_NAME:?}" "${MBA_WEB_ORIGIN:?}"
: "${MBA_COGNITO_DOMAIN_NAME:?}" "${MBA_VIEWER_CERTIFICATE_ARN:?}" "${MBA_SES_FROM_EMAIL:?}"
: "${MBA_SES_IDENTITY_ARN:?}" "${MBA_GOOGLE_SECRET_ARN:?}"
case "$RELEASE_STAGE" in dev|staging|prod) ;; *) exit 2 ;; esac
[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ ]]
prefix="mba-$RELEASE_STAGE"
account=$(aws sts get-caller-identity --query Account --output text)
registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com"
cdk=(pnpm --filter @mba/infra exec cdk)
context=(-c "stage=$RELEASE_STAGE" -c "account=$account" -c "imageTag=$GITHUB_SHA")

deploy() {
  "${cdk[@]}" deploy "${context[@]}" --require-approval never "$@"
}

output() {
  local region=$1 stack=$2 key=$3 value
  value=$(aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$key'].OutputValue | [0]" --output text)
  [[ -n "$value" && "$value" != None ]] || { echo "Missing $stack output $key" >&2; return 1; }
  echo "$value"
}

# Enhanced scanning must complete before the new task definitions may run.
# https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-scanning-enhanced.html
wait_for_scan() {
  local repo=$1 result status
  for ((attempt=0; attempt<90; attempt++)); do
    if result=$(aws ecr describe-image-scan-findings --repository-name "$repo" --image-id "imageTag=$GITHUB_SHA" 2>&1); then
      status=$(jq -r '.imageScanStatus.status' <<< "$result")
      case "$status" in
        COMPLETE|ACTIVE)
          if jq -e '.imageScanFindings.imageScanCompletedAt != null' >/dev/null <<< "$result"; then
            jq -e '(.imageScanFindings.findingSeverityCounts.CRITICAL // 0) == 0' >/dev/null <<< "$result" || {
              echo "Critical image findings for $repo" >&2; return 1;
            }
            return 0
          fi ;;
        PENDING|IN_PROGRESS) ;;
        *) echo "Scan returned $status for $repo" >&2; return 1 ;;
      esac
    elif [[ "$result" != *ScanNotFoundException* ]]; then
      echo "$result" >&2; return 1
    fi
    sleep 10
  done
  echo "Scan deadline exceeded for $repo" >&2
  return 1
}

# Cognito validates the custom domain's parent A record when creating its distribution.
# https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-add-custom-domain.html
node --input-type=module -e "import { resolve4 } from 'node:dns/promises'; await resolve4(process.env.MBA_COGNITO_DOMAIN_NAME.split('.').slice(1).join('.'))"
# https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_GetEmailIdentity.html
aws sesv2 get-email-identity --email-identity "${MBA_SES_IDENTITY_ARN##*:identity/}" --query VerifiedForSendingStatus --output json | jq -e '. == true' >/dev/null || {
  echo "SES sender identity must be verified in $AWS_REGION" >&2; exit 1;
}

pnpm --filter @mba/infra build
deploy "$prefix-Registry"
scan_mode=$(aws ecr get-registry-scanning-configuration --query scanningConfiguration.scanType --output text)
[[ "$scan_mode" == ENHANCED ]] || { echo "Enable ECR enhanced scanning in $AWS_REGION" >&2; exit 1; }
aws ecr get-login-password | docker login --username AWS --password-stdin "$registry"

for app in web api worker; do
  repo="mba/$RELEASE_STAGE/$app"
  # The repositories use immutable tags. Resume an interrupted release with its existing image.
  if ! lookup=$(aws ecr describe-images --repository-name "$repo" --image-ids "imageTag=$GITHUB_SHA" 2>&1); then
    [[ "$lookup" == *ImageNotFoundException* ]] || { echo "$lookup" >&2; exit 1; }
    image="$registry/$repo:$GITHUB_SHA"
    docker build --file "apps/$app/Dockerfile" --tag "$image" .
    docker push "$image"
  fi
done
for app in web api worker; do wait_for_scan "mba/$RELEASE_STAGE/$app"; done

deploy "$prefix-Migration"
cluster=$(output "$AWS_REGION" "$prefix-Migration" ClusterName)
task_definition=$(output "$AWS_REGION" "$prefix-Migration" MigrationTaskArn)
subnets=$(output "$AWS_REGION" "$prefix-Migration" SubnetIds)
group=$(output "$AWS_REGION" "$prefix-Migration" TaskSecurityGroup)
network=$(jq -cn --arg s "$subnets" --arg g "$group" '{awsvpcConfiguration:{subnets:($s|split(",")),securityGroups:[$g],assignPublicIp:"DISABLED"}}')

# https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_RunTask.html
run=$(aws ecs run-task --launch-type FARGATE --cluster "$cluster" --task-definition "$task_definition" --network-configuration "$network")
task=$(jq -er 'select(.failures == []) | .tasks[0].taskArn' <<< "$run")
aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task"
result=$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task")
jq -e '.failures == [] and (.tasks[0].containers | map(select(.name == "bootstrap" or .name == "migrate")) | length == 2 and all(.exitCode == 0))' <<< "$result" >/dev/null || {
  echo "Database preparation failed; inspect ECS task $task" >&2; exit 1;
}

deploy "$prefix-Waf"
web_acl=$(output us-east-1 "$prefix-Waf" WebAclArn)
deploy --all --parameters "$prefix-Edge:WebAclArn=$web_acl"
health=$(output "$AWS_REGION" "$prefix-Edge" HealthUrl)
curl --proto '=https' --fail --silent --show-error --retry 8 --retry-all-errors --max-time 15 "$health" | jq -e '.status == "ok"'
