#!/bin/bash
# Calls to the GitHub API made as you, through gh. Source it after common.sh; don't run it.
#
# None of these functions exits, so each can be used where bash has `set -e` switched
# off: in a condition or inside $(...).
#
# The original is shared/lib/github-api.sh. scripts/sync-shared.sh copies it into the
# plugins that use it: edit the original, then run that script.

# GETs $2 with the gh command $1 and prints the answer as JSON: the body, {"ok":true}
# for an empty one, or {"error":STATUS} for an HTTP error. It never fails, so every
# answer can be recorded.
get_with() {
  local body status
  if body=$("$1" api "$2" 2>/dev/null); then
    if [ -n "$body" ]; then printf '%s' "$body"; else printf '{"ok":true}'; fi
  else
    status=$(printf '%s' "$body" | jq -r '.status // empty' 2>/dev/null) || status=""
    case $status in
      '' | *[!0-9]*) status=0 ;;
    esac
    printf '{"error":%s}' "$status"
  fi
}

# GETs $1 as you.
get() { get_with gh_user "$1"; }

is_error() {
  case $1 in
    '{"error":'*) return 0 ;;
  esac
  return 1
}

# The HTTP status in an answer that is_error accepts. 0 stands for no answer at all.
error_status() {
  printf '%s' "$1" | jq -r '.error'
}

# Runs the GraphQL query $1 as you, with the arguments after it handed to gh as the
# query's variables, and prints the answer: the body, or {"error":STATUS,"type":"TYPE"}
# when gh fails. TYPE is what GitHub called the first error, such as NOT_FOUND, or
# nothing. It never fails.
graphql() {
  local query=$1 body status type
  shift
  if body=$(gh_user api graphql "$@" -f query="$query" 2>/dev/null); then
    printf '%s' "$body"
  else
    status=$(printf '%s' "$body" | jq -r '.status // empty' 2>/dev/null) || status=""
    case $status in
      '' | *[!0-9]*) status=0 ;;
    esac
    type=$(printf '%s' "$body" | jq -r '.errors[0].type // empty' 2>/dev/null) || type=""
    case $type in
      *[!A-Z_]*) type="" ;;
    esac
    printf '{"error":%s,"type":"%s"}' "$status" "$type"
  fi
}

# Prints the workflows on branch $2 of repository $1 as one JSON object, file name to
# text: {} when there are none, and {"error":STATUS} when they couldn't all be read. It
# reads at most 30 files.
workflows() {
  local listing names file text entries=""
  listing=$(get "repos/$1/contents/.github/workflows?ref=$2")
  if is_error "$listing"; then
    if [ "$listing" = '{"error":404}' ]; then printf '{}'; else printf '%s' "$listing"; fi
    return 0
  fi
  names=$(printf '%s' "$listing" | jq -r 'if type == "array"
      then [.[] | select(.type == "file") | .name | select(test("^[A-Za-z0-9._-]+\\.ya?ml$"))] | .[:30][]
      else empty end') || names=""
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    if ! text=$(gh_user api "repos/$1/contents/.github/workflows/$file?ref=$2" \
      -H "Accept: application/vnd.github.raw" 2>/dev/null); then
      printf '{"error":0}'
      return 0
    fi
    entries="$entries$(printf '%s' "$text" | jq -Rs -c --arg key "$file" '{key: $key, value: .}')
"
  done <<NAMES
$names
NAMES
  printf '%s' "$entries" | jq -s -c 'from_entries'
}

# Sends a request with method $1 to $2, with the JSON in $3 as its body when there is
# one, and prints GitHub's answer. When GitHub refuses, it prints the reason on stderr
# and returns 1.
send() {
  local method=$1 path=$2 body=${3:-} answer message status
  if [ -n "$body" ]; then
    answer=$(printf '%s' "$body" | gh_user api -X "$method" "$path" --input - 2>/dev/null) && {
      printf '%s' "$answer"
      return 0
    }
  else
    answer=$(gh_user api -X "$method" "$path" 2>/dev/null) && {
      printf '%s' "$answer"
      return 0
    }
  fi
  message=$(printf '%s' "$answer" | jq -r '.message // empty' 2>/dev/null) || message=""
  status=$(printf '%s' "$answer" | jq -r '.status // empty' 2>/dev/null) || status=""
  echo "$SDT_PROGRAM: GitHub refused $method $path: ${message:-it gave no reason}${status:+ (HTTP $status)}" >&2
  return 1
}
