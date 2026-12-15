-- LightCord 0002_search.sql (plan 4.6): full-text search over messages.content.
-- Russian stemming + `simple` config (latin/nicknames) concatenated, GIN index (D1).

ALTER TABLE messages
ADD COLUMN content_tsv tsvector
GENERATED ALWAYS AS (to_tsvector('russian', content) || to_tsvector('simple', content)) STORED;

CREATE INDEX messages_content_tsv_gin ON messages USING GIN (content_tsv);
