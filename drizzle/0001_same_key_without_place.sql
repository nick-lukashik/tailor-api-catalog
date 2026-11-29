-- D-141: the soft-duplicate key is company and title; the place is left out.
-- Company and title keys hold no `|`, so the first two parts are the new key.
UPDATE "vacancies" SET "same_key" = split_part("same_key", '|', 1) || '|' || split_part("same_key", '|', 2) WHERE "same_key" IS NOT NULL;
