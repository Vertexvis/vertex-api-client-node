#!/usr/bin/env bash
set -o errexit -o noclobber -o nounset

function git_current_branch() {
  local ref
  ref=$(git symbolic-ref --quiet HEAD 2> /dev/null)
  local ret=$?

  if [[ $ret != 0 ]]; then
    [[ $ret == 128 ]] && return
    ref=$(git rev-parse --short HEAD 2> /dev/null) || return
  fi
  echo "${ref#refs/heads/}"
}

function generate_client() {
  yarn generate
  yarn verify
}

function create_pull_request() {
  git commit --all --message "Update to latest spec"
  git push --set-upstream origin "$(git_current_branch)"
  gh pr create --reviewer danschultz --title "[$(git_current_branch | tr '[:lower:]' '[:upper:]')]: Update to latest spec"
}

generate_client
./scripts/version.sh "$@"
create_pull_request
