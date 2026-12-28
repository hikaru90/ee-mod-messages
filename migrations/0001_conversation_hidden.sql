-- Deleting a chat for oneself (wish 6fe38055), per person and conversation. Only adds: nothing is hidden before it.
-- hidden_at: out of the person's list since then; a later message (in a channel: one that mentions them) or
-- opening it again brings it back. cleared_at: the person's history starts after it (direct messages).
ALTER TABLE "message_conversation_members" ADD COLUMN IF NOT EXISTS "hidden_at" timestamp with time zone;
ALTER TABLE "message_conversation_members" ADD COLUMN IF NOT EXISTS "cleared_at" timestamp with time zone;
