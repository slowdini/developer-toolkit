#!/bin/bash
# How pr-policy and pr-watch read a setting in git's agent-pr section that can be set more
# than once, so that both take the same values. Source it; don't run it. It needs is_login,
# from login.sh, and a function warn that takes one line about a value it left out.

# agent_pr_list KEY KIND
#
# Sets values to every value of agent-pr.KEY, one to a line, and origins to the files the
# values it keeps come from, separated by ", ". Git reads the global config before the
# repository's, so a repository's values add to the global ones. Each value comes once, in
# git's order. KIND says what a value is, check or login: one that isn't is left out with
# a warning.
agent_pr_list() {
  values=""
  origins=""
  local all line origin value
  all=$(git config --show-origin --get-all "agent-pr.$1" 2>/dev/null) || all=""
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    origin=${line%%	*}
    value=${line#*	}
    case $2 in
      check)
        if [ -z "$value" ]; then
          warn "agent-pr.$1 has an empty value, which names no check. It is left out."
          continue
        fi
        ;;
      login)
        if ! is_login "$value"; then
          warn "agent-pr.$1 is \"$value\", which isn't a GitHub login. It is left out."
          continue
        fi
        ;;
    esac
    case "
$values" in
      *"
$value
"*) continue ;;
    esac
    values="$values$value
"
    case ", $origins, " in
      *", $origin, "*) ;;
      *) origins="${origins:+$origins, }$origin" ;;
    esac
  done <<EOF
$all
EOF
}
