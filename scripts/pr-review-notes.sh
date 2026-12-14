#!/usr/bin/env bash

# Prints what reviewers left on a pull request that may still need work: each reviewer's latest
# review summary, React Doctor's summary comment, and every unresolved review thread. Takes a PR
# number, or else uses the current branch's PR.

set -euo pipefail

command -v gh >/dev/null 2>&1 || {
  echo "error: gh is required" >&2
  exit 1
}

pr="${1:-}"
pr_view="$(gh pr view ${pr:+"$pr"} --json number,title,url,headRefOid)"
pr_number="$(jq -r '.number' <<<"$pr_view")"
pr_title="$(jq -r '.title' <<<"$pr_view")"
pr_url="$(jq -r '.url' <<<"$pr_view")"
head_oid="$(jq -r '.headRefOid' <<<"$pr_view")"
repository="$(gh repo view --json nameWithOwner --jq '.nameWithOwner')"
repository_owner="${repository%%/*}"
repository_name="${repository#*/}"

printf '# Review notes for PR #%s: %s\n\n' "$pr_number" "$pr_title"
printf '%s\n\n' "$pr_url"

review_threads="$(
  gh api graphql --paginate --slurp \
    -F owner="$repository_owner" \
    -F name="$repository_name" \
    -F number="$pr_number" \
    -f query='query($owner: String!, $name: String!, $number: Int!, $endCursor: String) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          reviewThreads(first: 100, after: $endCursor) {
            nodes {
              isResolved
              path
              line
              originalLine
              comments(first: 100) {
                nodes {
                  author { login }
                  body
                  createdAt
                  replyTo { id }
                  url
                }
              }
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      }
    }'
)"

# Summaries cannot be resolved like threads, so each reviewer's latest one counts, and React
# Doctor's latest comment, which it edits in place.
summaries="$(
  gh api graphql \
    -F owner="$repository_owner" \
    -F name="$repository_name" \
    -F number="$pr_number" \
    -f query='query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          reviews(last: 100) {
            nodes {
              author { login }
              state
              body
              submittedAt
              commit { oid }
              url
            }
          }
          comments(last: 100) {
            nodes {
              author { login }
              body
              updatedAt
              url
            }
          }
        }
      }
    }'
)"

# Reviewers' notes carry metadata in HTML comments, footers after Pullfrog's divider, and severity
# badges as images whose alt text says the severity.
jq_functions='
  def clean:
    sub("<!-- PULLFROG_DIVIDER_DO_NOT_REMOVE_PLZ -->[\\s\\S]*$"; "")
    | gsub("<!--[\\s\\S]*?-->"; "")
    | gsub("<img[^>]*\\balt=\"(?<alt>[^\"]*)\"[^>]*>"; "\(.alt)")
    | gsub("\\n{3,}"; "\n\n")
    | sub("^\\s+"; "")
    | sub("\\s+$"; "");
  def has_text: test("\\S");
'

# A reviewer's latest summary, and the earlier ones it links to: Pullfrog reviews only what changed
# since its last review, and links to earlier reviews whose findings are still open. An approval
# clears what the reviewer asked for before, even without a body; other empty reviews, such as
# Pullfrog's that only carry inline comments, do not.
review_summaries="$(
  jq -c --arg head "$head_oid" "$jq_functions"'
    [
      .data.repository.pullRequest.reviews.nodes[]
      | {
          author: (.author.login // "ghost"),
          state,
          body: (.body // ""),
          submittedAt,
          commit: .commit.oid,
          url
        }
    ]
    | group_by(.author)
    | map(
        sort_by(.submittedAt) as $reviews
        | ($reviews | map(select((.body | has_text) or .state == "APPROVED")) | last) as $latest
        | if $latest == null or ($latest.body | has_text | not) then empty
          else
            [$latest + { linked: false }]
            + [
                $reviews[]
                | select(.url != $latest.url and (.body | has_text))
                | .url as $url
                | select($latest.body | contains($url))
                | . + { linked: true }
              ]
          end
      )
    | sort_by(.[0].submittedAt)
    | flatten
    | map(. + { stale: (.commit != $head), body: (.body | clean) })
  ' <<<"$summaries"
)"

react_doctor_comments="$(
  jq -c "$jq_functions"'
    [
      .data.repository.pullRequest.comments.nodes[]
      | select(.body | contains("<!-- react-doctor:summary -->"))
      | {
          author: (.author.login // "ghost"),
          updatedAt,
          body: (.body | clean),
          url
        }
    ]
    | sort_by(.updatedAt)
    | .[-1:]
  ' <<<"$summaries"
)"

unresolved_comments="$(
  jq -c "$jq_functions"'
    [
      .[].data.repository.pullRequest.reviewThreads.nodes[]
      | select(.isResolved | not)
      | . as $thread
      | .comments.nodes[]
      | {
          path: $thread.path,
          line: ($thread.line // $thread.originalLine),
          author: (.author.login // "ghost"),
          createdAt,
          isReply: (.replyTo != null),
          body: (.body | clean),
          url
        }
    ]
  ' <<<"$review_threads"
)"

summary_count="$(jq 'length' <<<"$review_summaries")"
react_doctor_count="$(jq 'length' <<<"$react_doctor_comments")"
comment_count="$(jq 'length' <<<"$unresolved_comments")"

if [[ "$summary_count" -eq 0 && "$react_doctor_count" -eq 0 && "$comment_count" -eq 0 ]]; then
  printf '_No review notes._\n'
  exit 0
fi

jq -r --arg head "${head_oid:0:7}" '
  .[] |
  (if .linked
    then "## Earlier review by @" + .author + "\n\n" +
      "_Linked from @" + .author + "’s latest review._\n\n"
    else "## Review by @" + .author + "\n\n" end) +
  "**@" + .author + "** · " + .submittedAt + "\n\n" +
  (if .stale
    then "_Written against " + .commit[0:7] + "; the PR is now at " + $head +
      ". Check each finding against the current code._\n\n"
    else "" end) +
  .body + "\n\n" +
  "[View on GitHub](" + .url + ")\n"
' <<<"$review_summaries"

jq -r '
  .[] |
  "## React Doctor\n\n" +
  "**@" + .author + "** · updated " + .updatedAt + "\n\n" +
  .body + "\n\n" +
  "[View on GitHub](" + .url + ")\n"
' <<<"$react_doctor_comments"

if [[ "$comment_count" -eq 0 ]]; then
  printf '_No unresolved review threads._\n'
  exit 0
fi

printf '_%s unresolved review note%s._\n\n' \
  "$comment_count" \
  "$([[ "$comment_count" -eq 1 ]] && printf '' || printf 's')"

jq -r '
  .[] |
  "## " + .path +
  (if .line then ":" + (.line | tostring) else "" end) + "\n\n" +
  "**@" + .author + "** · " + .createdAt +
  (if .isReply then " · reply" else "" end) + "\n\n" +
  .body + "\n\n" +
  "[View on GitHub](" + .url + ")\n"
' <<<"$unresolved_comments"
