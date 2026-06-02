import Anthropic from "@anthropic-ai/sdk";
import type { AskAlphaAccess } from "@/lib/ask-alpha-access";
import { env } from "@/lib/env";
import type { createSupabaseServiceClient } from "@/lib/supabase/server";
import {
  hydrateDevelopers,
  READ_TOOL_NAMES,
  runTool,
  SYSTEM_PROMPT,
  TOOLS,
  type ProjectCardPayload,
} from "@/app/api/ask-alpha/route";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

/**
 * One round-trip with Ask Alpha:
 *   - persist the new user message
 *   - run the Claude tool loop end-to-end
 *   - persist the assistant reply (and cards)
 *   - bump the conversation's updated_at
 *
 * Used by BOTH the web /api/ask-alpha POST handler and the WhatsApp webhook.
 *
 * The caller is responsible for auth (we don't re-check). Pass the calling
 * user's id, the conversation row's id, and their ask_alpha_access level —
 * we filter the tool list and tweak the system prompt accordingly.
 */

export interface RunTurnInput {
  svc: ServiceClient;
  conversationId: string;
  userId: string;
  userMessage: string;
  /** Existing assistant/user messages from the conversation, in order. */
  history: Array<{ role: "user" | "assistant"; content: string }>;
  access: AskAlphaAccess;
  projectId?: number | null;
}

export interface RunTurnResult {
  reply: string;
  cards: ProjectCardPayload[];
}

export async function runAlphaTurn(input: RunTurnInput): Promise<RunTurnResult> {
  const { svc } = input;

  // 1. Persist the inbound user message.
  await svc.from("ask_alpha_messages").insert({
    conversation_id: input.conversationId,
    role: "user",
    content: input.userMessage,
  });

  // 2. Build the conversation array Claude expects.
  const conversation: Anthropic.MessageParam[] = [
    ...input.history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: input.userMessage },
  ];

  // 3. System blocks — base prompt + access-level rider + project context.
  const systemBlocks: Anthropic.TextBlockParam[] = [{ type: "text", text: SYSTEM_PROMPT }];
  if (input.access === "read") {
    systemBlocks.push({
      type: "text",
      text: "This user has READ-ONLY access. The update_project and set_project_published tools are not available — if asked to change something, politely decline and tell them to contact a workspace admin.",
    });
  }
  if (input.projectId != null) {
    systemBlocks.push({
      type: "text",
      text: `Conversation context: the user is currently viewing project id ${input.projectId}. Default to this project for "this project", "the units", "files", etc.`,
    });
  }

  // 4. Tool list — strip writes for read-only users.
  const tools =
    input.access === "write" ? TOOLS : TOOLS.filter((t) => READ_TOOL_NAMES.has(t.name));

  // 5. Run the loop. Up to 10 tool-use rounds.
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY() });
  const model = env.ANTHROPIC_MODEL();
  const cardsOut = new Map<number, ProjectCardPayload>();
  let finalText = "";

  for (let safety = 0; safety < 10; safety++) {
    const response = await client.messages.create({
      model,
      max_tokens: 2048,
      system: systemBlocks,
      tools,
      messages: conversation,
    });

    const toolUses = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
    );
    const textParts = response.content.filter(
      (b): b is Anthropic.TextBlock => b.type === "text",
    );
    finalText = textParts.map((b) => b.text).join("\n").trim();

    if (response.stop_reason !== "tool_use" || toolUses.length === 0) break;

    conversation.push({ role: "assistant", content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      const result = await runTool(
        tu.name,
        (tu.input ?? {}) as Record<string, unknown>,
        svc,
        svc,
        cardsOut,
        input.userId,
      );
      toolResults.push({
        type: "tool_result",
        tool_use_id: tu.id,
        content: JSON.stringify(result),
      });
    }
    conversation.push({ role: "user", content: toolResults });
  }

  // 6. Hydrate developers on the cards (logos + names) for the UI.
  const cards = Array.from(cardsOut.values());
  await hydrateDevelopers(svc, cards);

  const reply = finalText || "(no response)";

  // 7. Persist the assistant message.
  await svc.from("ask_alpha_messages").insert({
    conversation_id: input.conversationId,
    role: "assistant",
    content: reply,
    cards: cards.length > 0 ? cards : null,
  });
  await svc
    .from("ask_alpha_conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", input.conversationId);

  return { reply, cards };
}
