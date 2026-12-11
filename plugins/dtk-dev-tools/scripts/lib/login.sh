#!/bin/bash
# The form of a GitHub login, which pr-policy checks agent-pr.quietLogin against and pr-watch
# checks --quiet-login against. Source it; don't run it.

# is_login STRING: succeeds when STRING has the form of a GitHub login. A GitHub App's login
# ends in [bot].
is_login() {
  local re='^[A-Za-z0-9][A-Za-z0-9_-]*(\[bot\])?$'
  [[ $1 =~ $re ]]
}
