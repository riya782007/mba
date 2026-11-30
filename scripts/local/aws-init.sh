#!/bin/sh
set -eu
# LocalStack's ready hook runs on every start. SQS create-queue is idempotent
# for an existing queue with identical attributes.
# https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_CreateQueue.html
dlq_url=$(awslocal sqs create-queue --queue-name ping-dlq --region ap-south-1 --query QueueUrl --output text)
dlq_arn=$(awslocal sqs get-queue-attributes --queue-url "$dlq_url" --attribute-names QueueArn --region ap-south-1 --query Attributes.QueueArn --output text)
awslocal sqs create-queue --queue-name ping --region ap-south-1 --attributes "{\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"$dlq_arn\\\",\\\"maxReceiveCount\\\":\\\"5\\\"}\"}" >/dev/null
