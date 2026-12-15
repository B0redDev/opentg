import { z } from 'zod'

export interface Tool {
  write: boolean
  /** A write that needs no approval, because it sends nothing. */
  unprompted?: boolean
  description: string
  input: z.ZodObject
}

const chat_id = z.number().int().describe('Chat id, the first column of the chats list')
const message_id = z.number().int()
const target = {
  chat_id,
  chat_name: z
    .string()
    .describe('Label of that chat exactly as the chats list prints it; refused when it does not match chat_id'),
}
// Telegram answers at most 100 per request: more would come back cut, without a word. The chats list pages, so it can take more.
const limit = (fallback: number, most = 100) =>
  z.number().int().min(1).max(most).optional().describe(`Default ${fallback}, at most ${most}`)
const markdown = z.boolean().optional().describe('Parse text as Markdown (**bold**, `code`, [link](url)); default plain')
const date = z.iso.date().optional().describe('YYYY-MM-DD, your local time')
// No more than the hourly ceiling of writes, which counts each message.
const message_ids = z.array(z.number().int()).min(1).max(30).describe('Up to 30 message ids')
const reply_to = z.number().int().optional().describe('Message id to reply to')
const topic_id = z.number().int().optional().describe('Topic of a forum group, from the topics list')

export const tools = {
  telegram_chats: {
    write: false,
    description:
      'List Telegram chats, most recent first: id, label, kind, unread count, last message. `query` finds chats and contacts by name or @username; `unread` and `waiting` show what needs an answer.',
    input: z.object({
      query: z.string().optional(),
      unread: z.boolean().optional().describe('Only chats with unread messages; muted ones only when they mention the user'),
      muted: z.boolean().optional().describe('With unread: muted chats too'),
      waiting: z.boolean().optional().describe('Only private chats where the other person wrote last'),
      kind: z.enum(['user', 'bot', 'group', 'channel']).optional(),
      limit: limit(30, 200),
    }),
  },
  telegram_topics: {
    write: false,
    description:
      'List the topics of a forum group (the chats list marks it `forum`): id, title, unread count, last message.',
    input: z.object({ chat_id, query: z.string().optional(), limit: limit(30) }),
  },
  telegram_messages: {
    write: false,
    description:
      'Read one chat, oldest first, without marking anything read. Default: the latest 30 messages. `unread` keeps what the user has not read yet, `before_id` pages back, `around_id` shows a message in context.',
    input: z.object({
      chat_id,
      topic_id,
      limit: limit(30),
      since: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/)
        .optional()
        .describe('Only messages from this local day, YYYY-MM-DD, or time, YYYY-MM-DDTHH:MM, on: keeps old history out of the read'),
      unread: z.boolean().optional().describe("Only the messages after the last one the user read; the user's own replies among them stay"),
      before_id: z.number().int().optional(),
      around_id: z.number().int().optional(),
    }),
  },
  telegram_search: {
    write: false,
    description: 'Search messages by text: in one chat, or in every chat when chat_id is omitted.',
    input: z.object({
      query: z.string(),
      chat_id: chat_id.optional(),
      from_id: z.number().int().optional().describe('Only messages by this user id; needs chat_id'),
      topic_id,
      since: date,
      until: date.describe('Last day to include, YYYY-MM-DD, your local time'),
      limit: limit(20),
    }),
  },
  telegram_scheduled: {
    write: false,
    description: 'List the messages scheduled in a chat, by the time they go out.',
    input: z.object({ chat_id }),
  },
  telegram_wait: {
    write: false,
    description:
      'Wait for new incoming messages in a chat, such as the answer to a message just sent, and return them; without `chat_id`, wait for any chat that `chats --unread` would list and return one row per chat. Says so when none came.',
    input: z.object({
      chat_id: chat_id.optional(),
      after_id: z
        .number()
        .int()
        .optional()
        .describe('Only messages after this id, e.g. the one a send returned; default: the latest one now'),
      timeout: z.number().int().min(1).max(280).optional().describe('Seconds to wait, default 60'),
    }),
  },
  telegram_download: {
    write: false,
    description:
      'Download the photo, file, video or voice message attached to a message. Returns the local path. Files over 1 GB are refused.',
    input: z.object({ chat_id, message_id }),
  },
  telegram_transcribe: {
    write: false,
    description: 'Transcribe a voice, audio or video message on this Mac and return its text.',
    input: z.object({ chat_id, message_id }),
  },
  telegram_send: {
    write: true,
    description: 'Send a message as the user: text, files, or files with the text as caption. `schedule` sends it later.',
    input: z.object({
      ...target,
      text: z.string().optional(),
      files: z.array(z.string()).max(10).optional().describe('Up to 10 absolute paths; several files go as one album'),
      uncompressed: z.boolean().optional().describe('Send images and videos as documents, without compression'),
      reply_to,
      topic_id,
      markdown,
      silent: z.boolean().optional().describe('No notification sound'),
      schedule: z.string().optional().describe('Local date and time to send at, like 2026-12-24T09:00'),
    }),
  },
  telegram_draft: {
    write: true,
    unprompted: true,
    description:
      'Leave text as the draft of a chat, unsent: the user reviews and sends it from any Telegram app. Refused when the chat already holds a draft, unless `replace`.',
    input: z.object({ ...target, text: z.string(), reply_to, replace: z.boolean().optional() }),
  },
  telegram_edit: {
    write: true,
    description: "Replace the text of one of the user's own messages.",
    input: z.object({ ...target, message_id, text: z.string(), markdown }),
  },
  telegram_delete: {
    write: true,
    description: 'Delete messages for everyone in the chat.',
    input: z.object({ ...target, message_ids }),
  },
  telegram_unschedule: {
    write: true,
    description: 'Cancel scheduled messages before they go out.',
    input: z.object({ ...target, message_ids }),
  },
  telegram_forward: {
    write: true,
    description: 'Forward messages from one chat to another; chat_id and chat_name are the destination.',
    input: z.object({ ...target, from_chat_id: z.number().int(), message_ids }),
  },
  telegram_react: {
    write: true,
    description: 'Set the reaction on a message; an empty emoji removes it.',
    input: z.object({ ...target, message_id, emoji: z.string() }),
  },
  telegram_mark_read: {
    write: true,
    description: 'Mark a chat as read, mentions included.',
    input: z.object(target),
  },
} satisfies Record<string, Tool>

export type ToolName = keyof typeof tools

export const toolList: [string, Tool][] = Object.entries(tools)

/** The CLI command of a tool: telegram_mark_read is `opentg mark-read`. */
export function commandOf(name: string): string {
  return name.slice('telegram_'.length).replaceAll('_', '-')
}
