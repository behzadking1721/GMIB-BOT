-- The seeded legacy Reuters public RSS feed no longer returns a usable public
-- feed. Preserve the source row and all selections/history, but stop treating
-- it as an active/effective source. Personal sources (including Coindex) are
-- intentionally untouched.
UPDATE public.news_sources
SET active = false,
    status = 'red'
WHERE owner_id IS NULL
  AND kind = 'rss'
  AND lower(regexp_replace(coalesce(feed_url, website, ''), '/$', '')) =
      'https://feeds.reuters.com/reuters/worldnews';
