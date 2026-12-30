import type { ChatConfigLayer } from "../contracts/chat-config";
import type {
  ChatDefaultsInheritor,
  ProjectChatDefaults,
} from "../contracts/chat-defaults-contracts";
import { resolveChatConfig } from "../domain/chat-config";

/** Web chats always inherit the defaults; Slack integrations will join this list. */
const INHERITED_BY: readonly ChatDefaultsInheritor[] = [{ kind: "web" }];

export const toProjectChatDefaults = (
  chatDefaults: ChatConfigLayer | null,
): ProjectChatDefaults => ({
  chatDefaults,
  effective: resolveChatConfig({ project: chatDefaults }),
  inheritedBy: INHERITED_BY.map((inheritor) => ({ ...inheritor })),
});
