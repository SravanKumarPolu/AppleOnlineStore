#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

REGION="ap-southeast-2"
REGISTRY="286969501541.dkr.ecr.ap-southeast-2.amazonaws.com"
REPOSITORY="$REGISTRY/novacart/backend"

NAME="novacart-backend"
PREVIOUS="novacart-backend-previous"
CANDIDATE="novacart-backend-deploy-candidate"
ENV_FILE="/opt/novacart/backend.env"

TAG="${1:-}"

if [[ ! "$TAG" =~ ^[a-f0-9]{40}$ ]]; then
  echo "ERROR: Expected a full Git commit SHA." >&2
  exit 1
fi

if [[ "$EUID" -ne 0 ]]; then
  echo "ERROR: Deployment requires root." >&2
  exit 1
fi

export AWS_PAGER=""

exec 9>/opt/novacart/deploy.lock
flock -n 9 || {
  echo "Another deployment is running." >&2
  exit 1
}

[[ -s "$ENV_FILE" ]]
[[ "$(stat -c '%a:%u:%g' "$ENV_FILE")" == "600:0:0" ]]

IMAGE="$REPOSITORY:$TAG"
OLD_ID=""
NEW_ID=""
ROLLBACK=0

export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)

healthy() {
  curl -fsS --max-time 5 \
    http://127.0.0.1:3001/health/ready 2>/dev/null |
    python3 -c '
import json, sys
d = json.load(sys.stdin)
sys.exit(0 if d.get("status") == "ready"
    and d.get("checks", {}).get("database") is True
    else 1)
' 2>/dev/null
}

wait_ready() {
  for _ in $(seq 1 30); do
    if healthy; then
      return 0
    fi
    sleep 2
  done
  return 1
}

cleanup() {
  local rc=$?
  trap - EXIT
  set +e

  if [[ "$ROLLBACK" -eq 1 ]]; then
    echo "Deployment failed. Restoring previous backend." >&2

    if [[ -n "$NEW_ID" ]]; then
      docker rm -f "$NEW_ID" >/dev/null 2>&1
    fi

    if [[ "$(docker inspect -f '{{.Name}}' "$OLD_ID")" != "/$NAME" ]]; then
      docker rename "$OLD_ID" "$NAME"
    fi

    docker start "$OLD_ID" >/dev/null

    if wait_ready; then
      echo "ROLLBACK SUCCESSFUL"
    else
      echo "CRITICAL: Rollback health check failed." >&2
    fi
  elif [[ "$rc" -ne 0 && -n "$NEW_ID" ]]; then
    docker rm -f "$NEW_ID" >/dev/null 2>&1
  fi

  rm -rf -- "$DOCKER_CONFIG"
  exit "$rc"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

OLD_ID=$(docker inspect -f '{{.Id}}' "$NAME")

[[ "$(docker inspect -f '{{.State.Running}}' "$OLD_ID")" == true ]]

healthy || {
  echo "ERROR: Current backend is not healthy." >&2
  exit 1
}

if docker inspect "$CANDIDATE" >/dev/null 2>&1; then
  echo "ERROR: Existing deployment candidate found." >&2
  exit 1
fi

echo "Authenticating to Amazon ECR..."

aws ecr get-login-password --region "$REGION" |
  docker login --username AWS --password-stdin "$REGISTRY"

echo "Pulling verified backend image..."

docker pull "$IMAGE"

TARGET_ID=$(docker image inspect -f '{{.Id}}' "$IMAGE")
CURRENT_ID=$(docker inspect -f '{{.Image}}' "$OLD_ID")

if [[ "$TARGET_ID" == "$CURRENT_ID" ]]; then
  echo "Requested image is already running and healthy."
  exit 0
fi

STREAM="backend-$(date -u +%Y%m%dT%H%M%SZ)-${TAG:0:8}"

echo "Preparing replacement container..."

NEW_ID=$(docker create \
  --name "$CANDIDATE" \
  --restart unless-stopped \
  --memory 384m \
  --memory-swap 384m \
  --env NODE_OPTIONS=--max-old-space-size=192 \
  --env-file "$ENV_FILE" \
  --publish 127.0.0.1:3001:3001 \
  --log-driver awslogs \
  --log-opt awslogs-region="$REGION" \
  --log-opt awslogs-group=/novacart/portfolio/backend \
  --log-opt awslogs-stream="$STREAM" \
  --log-opt awslogs-create-group=false \
  --log-opt mode=non-blocking \
  --log-opt max-buffer-size=1m \
  --log-opt cache-max-size=5m \
  --log-opt cache-max-file=3 \
  "$IMAGE")

if docker inspect "$PREVIOUS" >/dev/null 2>&1; then
  [[ "$(docker inspect -f '{{.State.Running}}' "$PREVIOUS")" == false ]]
  docker rm "$PREVIOUS"
fi

ROLLBACK=1

echo "Replacing existing backend..."

docker stop --time 30 "$OLD_ID"
docker rename "$OLD_ID" "$PREVIOUS"

docker rename "$NEW_ID" "$NAME"
docker start "$NEW_ID"

echo "Checking application readiness..."

if ! wait_ready; then
  echo "ERROR: New backend failed readiness checks." >&2
  exit 1
fi

ROLLBACK=0

echo "DEPLOYMENT SUCCESSFUL"
echo "Commit: $TAG"
echo "CloudWatch stream: $STREAM"
echo "Previous container retained for rollback."
