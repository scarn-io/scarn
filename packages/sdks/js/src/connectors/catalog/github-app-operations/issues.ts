/**
 * Issues, their comments, labels and assignees
 * (https://docs.github.com/en/rest/issues). A pull request is an issue here:
 * commenting on, labelling or assigning a pull request uses its number as
 * `issue_number`.
 */
import type { HttpOperation } from "../../http-operations";
import {
  integerId,
  jsonBody,
  logins,
  markdownBody,
  page,
  perPage,
  repoParams,
} from "./shared";

const issueParams = {
  ...repoParams,
  issue_number: integerId("The issue's or pull request's number."),
};

const commentParams = {
  ...repoParams,
  comment_id: integerId("The comment's ID."),
};

const labelNames = logins("Label names.");

export const issueOperations: HttpOperation[] = [
  {
    name: "get_issue",
    description:
      "Gets one issue (or pull request, by its number): title, body, state, author, labels, assignees, milestone and comment count. Docs: https://docs.github.com/en/rest/issues/issues#get-an-issue",
    method: "GET",
    path: "/repos/{owner}/{repo}/issues/{issue_number}",
    params: { path: issueParams },
  },
  {
    name: "create_issue",
    description:
      "Opens an issue with a title and optional body, labels and assignees, and returns it with its number. Docs: https://docs.github.com/en/rest/issues/issues#create-an-issue",
    method: "POST",
    path: "/repos/{owner}/{repo}/issues",
    params: { path: repoParams },
    body: jsonBody(
      {
        title: { type: "string", minLength: 1, description: "The title." },
        body: markdownBody("The description, in Markdown."),
        labels: labelNames,
        assignees: logins("Logins of the users to assign."),
        milestone: integerId("The milestone's number."),
      },
      ["title"],
    ),
  },
  {
    name: "update_issue",
    description:
      "Updates an issue's title, body, state, labels, assignees or milestone; pass only the fields to change. `labels` and `assignees` replace the current ones; use add_labels or add_assignees to add. Docs: https://docs.github.com/en/rest/issues/issues#update-an-issue",
    method: "PATCH",
    path: "/repos/{owner}/{repo}/issues/{issue_number}",
    params: { path: issueParams },
    body: jsonBody({
      title: { type: "string", minLength: 1, description: "The new title." },
      body: markdownBody("The new description, in Markdown."),
      state: {
        type: "string",
        enum: ["open", "closed"],
        description: "`closed` closes the issue; `open` reopens it.",
      },
      state_reason: {
        type: "string",
        enum: ["completed", "not_planned", "reopened"],
        description: "Why the state changed.",
      },
      labels: labelNames,
      assignees: logins("Logins of the users to assign."),
      milestone: {
        type: ["integer", "null"],
        description: "The milestone's number, or null to remove it.",
      },
    }),
  },
  {
    name: "list_issue_comments",
    description:
      "Lists the comments on an issue or pull request, oldest first, with each comment's ID, author and body. Review comments on a diff aren't included. Docs: https://docs.github.com/en/rest/issues/comments#list-issue-comments",
    method: "GET",
    path: "/repos/{owner}/{repo}/issues/{issue_number}/comments",
    params: {
      path: issueParams,
      query: {
        since: {
          type: "string",
          format: "date-time",
          description:
            "Only comments updated at or after this ISO 8601 time.",
        },
        per_page: perPage,
        page,
      },
    },
  },
  {
    name: "create_issue_comment",
    description:
      "Comments on an issue or pull request, as the Scarn GitHub App's bot. Docs: https://docs.github.com/en/rest/issues/comments#create-an-issue-comment",
    method: "POST",
    path: "/repos/{owner}/{repo}/issues/{issue_number}/comments",
    params: { path: issueParams },
    body: jsonBody({ body: markdownBody("The comment, in Markdown.") }, [
      "body",
    ]),
  },
  {
    name: "update_issue_comment",
    description:
      "Replaces the body of a comment on an issue or pull request, e.g. to update a status comment in place. Docs: https://docs.github.com/en/rest/issues/comments#update-an-issue-comment",
    method: "PATCH",
    path: "/repos/{owner}/{repo}/issues/comments/{comment_id}",
    params: { path: commentParams },
    body: jsonBody({ body: markdownBody("The new comment, in Markdown.") }, [
      "body",
    ]),
  },
  {
    name: "add_labels",
    description:
      "Adds labels to an issue or pull request, keeping its current ones. A label that doesn't exist in the repository is created. Docs: https://docs.github.com/en/rest/issues/labels#add-labels-to-an-issue",
    method: "POST",
    path: "/repos/{owner}/{repo}/issues/{issue_number}/labels",
    params: { path: issueParams },
    body: jsonBody({ labels: { ...labelNames, minItems: 1 } }, ["labels"]),
  },
  {
    name: "remove_label",
    description:
      "Removes one label from an issue or pull request and returns the labels left. Docs: https://docs.github.com/en/rest/issues/labels#remove-a-label-from-an-issue",
    method: "DELETE",
    path: "/repos/{owner}/{repo}/issues/{issue_number}/labels/{name}",
    params: {
      path: {
        ...issueParams,
        name: { type: "string", minLength: 1, description: "The label's name." },
      },
    },
    destructive: false,
  },
  {
    name: "add_assignees",
    description:
      "Adds up to 10 assignees to an issue or pull request, keeping its current ones. Users without push access are silently skipped. Docs: https://docs.github.com/en/rest/issues/assignees#add-assignees-to-an-issue",
    method: "POST",
    path: "/repos/{owner}/{repo}/issues/{issue_number}/assignees",
    params: { path: issueParams },
    body: jsonBody(
      {
        assignees: {
          ...logins("Logins of the users to assign."),
          minItems: 1,
          maxItems: 10,
        },
      },
      ["assignees"],
    ),
  },
];
