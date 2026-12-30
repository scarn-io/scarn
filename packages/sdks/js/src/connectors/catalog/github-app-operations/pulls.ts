/** Pull requests and their reviews (https://docs.github.com/en/rest/pulls). */
import type { JsonSchema } from "../../../json";
import type { HttpOperation } from "../../http-operations";
import {
  integerId,
  jsonBody,
  logins,
  markdownBody,
  page,
  perPage,
  repoParams,
  sha,
} from "./shared";

const pullParams = {
  ...repoParams,
  pull_number: integerId("The pull request's number."),
};

const reviewCommentSide: JsonSchema = {
  type: "string",
  enum: ["LEFT", "RIGHT"],
  description:
    "Which side of the diff: `RIGHT` (default) for added or unchanged lines, `LEFT` for deleted lines.",
};

export const pullOperations: HttpOperation[] = [
  {
    name: "get_pull_request",
    description:
      "Gets one pull request: title, body, state, draft flag, author, head and base branches and SHAs, mergeability, labels, assignees and requested reviewers. Docs: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request",
    method: "GET",
    path: "/repos/{owner}/{repo}/pulls/{pull_number}",
    params: { path: pullParams },
  },
  {
    name: "list_pull_request_files",
    description:
      "Lists the files a pull request changes, with each file's status, additions, deletions and patch (up to 3000 files). Docs: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files",
    method: "GET",
    path: "/repos/{owner}/{repo}/pulls/{pull_number}/files",
    params: { path: pullParams, query: { per_page: perPage, page } },
  },
  {
    name: "list_pull_request_commits",
    description:
      "Lists a pull request's commits, oldest first (up to 250), with each commit's SHA, message and author. Docs: https://docs.github.com/en/rest/pulls/pulls#list-commits-on-a-pull-request",
    method: "GET",
    path: "/repos/{owner}/{repo}/pulls/{pull_number}/commits",
    params: { path: pullParams, query: { per_page: perPage, page } },
  },
  {
    name: "update_pull_request",
    description:
      "Updates a pull request's title, body, base branch or state (close or reopen it). Pass only the fields to change. Docs: https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request",
    method: "PATCH",
    path: "/repos/{owner}/{repo}/pulls/{pull_number}",
    params: { path: pullParams },
    body: jsonBody({
      title: { type: "string", minLength: 1, description: "The new title." },
      body: markdownBody("The new description, in Markdown."),
      state: {
        type: "string",
        enum: ["open", "closed"],
        description: "`closed` closes the pull request; `open` reopens it.",
      },
      base: {
        type: "string",
        minLength: 1,
        description: "The branch to merge into, in this repository.",
      },
      maintainer_can_modify: {
        type: "boolean",
        description: "Whether maintainers may push to the head branch.",
      },
    }),
  },
  {
    name: "create_pull_request_review",
    description:
      "Submits a review on a pull request: approve it, request changes, or comment, with an overall body and optional line comments. Leaving out `event` creates a pending review that only its author sees. Docs: https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request",
    method: "POST",
    path: "/repos/{owner}/{repo}/pulls/{pull_number}/reviews",
    params: { path: pullParams },
    body: jsonBody({
      commit_id: {
        ...sha,
        description: "The commit to review (default: the latest).",
      },
      body: markdownBody(
        "The review's overall comment, in Markdown. Required for REQUEST_CHANGES and COMMENT.",
      ),
      event: {
        type: "string",
        enum: ["APPROVE", "REQUEST_CHANGES", "COMMENT"],
        description: "The verdict. Leave it out to keep the review pending.",
      },
      comments: {
        type: "array",
        description: "Comments on lines of the diff.",
        items: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "The file's path from the repo root.",
            },
            body: markdownBody("The comment, in Markdown."),
            line: {
              type: "integer",
              minimum: 1,
              description: "The line in the file the comment is on.",
            },
            side: reviewCommentSide,
            start_line: {
              type: "integer",
              minimum: 1,
              description: "For a multi-line comment, its first line.",
            },
            start_side: reviewCommentSide,
          },
          required: ["path", "body"],
          additionalProperties: false,
        },
      },
    }),
  },
  {
    name: "create_review_comment",
    description:
      "Comments on a line, or a range of lines, in a pull request's diff, outside a review. To reply to an existing review comment, pass `in_reply_to` with only `body`. Docs: https://docs.github.com/en/rest/pulls/comments#create-a-review-comment-for-a-pull-request",
    method: "POST",
    path: "/repos/{owner}/{repo}/pulls/{pull_number}/comments",
    params: { path: pullParams },
    body: jsonBody(
      {
        body: markdownBody("The comment, in Markdown."),
        commit_id: {
          ...sha,
          description:
            "The commit to comment on; use the pull request's latest head SHA.",
        },
        path: {
          type: "string",
          description: "The file's path from the repo root.",
        },
        line: {
          type: "integer",
          minimum: 1,
          description:
            "The line the comment is on (the last line of a range).",
        },
        side: reviewCommentSide,
        start_line: {
          type: "integer",
          minimum: 1,
          description: "For a multi-line comment, its first line.",
        },
        start_side: reviewCommentSide,
        subject_type: {
          type: "string",
          enum: ["line", "file"],
          description:
            "`file` comments on the whole file; leave out `line` then.",
        },
        in_reply_to: integerId(
          "The ID of a review comment to reply to; every other field but `body` is ignored.",
        ),
      },
      ["body"],
    ),
  },
  {
    name: "request_reviewers",
    description:
      "Requests reviews on a pull request from users or teams (by team slug). They must have access to the repository. Docs: https://docs.github.com/en/rest/pulls/review-requests#request-reviewers-for-a-pull-request",
    method: "POST",
    path: "/repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers",
    params: { path: pullParams },
    body: jsonBody({
      reviewers: logins("Logins of the users to request."),
      team_reviewers: logins("Slugs of the teams to request."),
    }),
  },
];
