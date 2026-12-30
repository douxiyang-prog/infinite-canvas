#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
app=ghcr.io/douxiyang-prog/infinite-canvas
api=$app-api
host=$(hostname)
echo "Host: $host"
df -h /
sudo docker system df
sudo docker ps -a --format '{{.Names}} {{.Image}} {{.Status}}'

inventory() {
    sudo docker image ls --no-trunc --format '{{.Repository}} {{.Tag}} {{.ID}}' |
        awk -v app="$app" -v api="$api" '$1==app || $1==api' | sort
}
before=$(inventory)
declare -A images=() pairs=()
for repo in "$app" "$api"; do
    sudo docker image inspect "$repo:latest" >/dev/null
done
while read -r repo tag id; do
    [[ $tag =~ ^backup-[0-9]{8}-[0-9]{6}$ ]] || continue
    images[$repo:$tag]=$id
    pairs[$tag]=1
done <<< "$before"
containers=$(sudo docker ps -aq)
used=""
if [[ -n $containers ]]; then
    used=$(sudo docker inspect --type container --format '{{.Image}}' $containers)
fi
keep=""
remove=()
while read -r tag; do
    [[ -n $tag ]] || continue
    if [[ -z ${images[$app:$tag]:-} || -z ${images[$api:$tag]:-} ]]; then
        echo "KEEP incomplete pair: $tag"
    elif [[ -z $keep ]]; then
        keep=$tag
        echo "KEEP latest complete pair: $tag"
    elif grep -Fxq -e "${images[$app:$tag]}" -e "${images[$api:$tag]}" <<< "$used"; then
        echo "KEEP referenced pair: $tag"
    else
        echo "REMOVE pair: $tag"
        remove+=("$app:$tag" "$api:$tag")
    fi
done < <(printf '%s\n' "${!pairs[@]}" | sort -r)
echo "Candidate tags: ${#remove[@]}"
[[ -n $keep ]] || { echo "No complete rollback pair. Stopping."; exit 1; }
old_packages() {
    find /tmp -maxdepth 1 -type f -user "$(id -un)" -mmin +1440 -name 'canvas-build-src-*.tar.gz' -print |
        awk '/^\/tmp\/canvas-build-src-[0-9]{8}-[0-9]{6}-[A-Za-z0-9._-]+-(source|69-offline)\.tar\.gz$/' | sort
}
packages=$(old_packages)
echo "REMOVE Canvas upgrade archives older than 24h (current user only):"
if [[ -n $packages ]]; then
    while read -r file; do du -h -- "$file"; done <<< "$packages"
else
    echo "None"
fi
read -r -p "Type CLEAN to remove listed pairs and archives on $host, or Enter to cancel: " answer
[[ $answer == CLEAN ]] || exit 0
after=$(inventory)
[[ $before == "$after" ]] || { echo "Image list changed. Run again."; exit 1; }
if (( ${#remove[@]} )); then sudo docker image rm "${remove[@]}"; fi
if [[ -n $packages && $packages == "$(old_packages)" ]]; then
    while read -r file; do rm -- "$file"; done <<< "$packages"
fi
read -r -p "Optional: type CACHE to prune unused Docker build cache older than 24h across ALL projects, or Enter to skip: " answer
if [[ $answer == CACHE ]]; then sudo docker builder prune --all --filter until=24h --force; fi
sudo docker system df
df -h /
