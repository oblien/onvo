import { Type as T } from '@sinclair/typebox';

/** What people can put on a message, in direct chats, in groups and in rooms. */
export const Reaction = T.Union([
  T.Literal('❤️'),
  T.Literal('😂'),
  T.Literal('🔥'),
  T.Literal('👏'),
  T.Literal('👍'),
  T.Literal('😮'),
]);
