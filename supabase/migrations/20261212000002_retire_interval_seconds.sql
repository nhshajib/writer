-- interval_seconds (the typical gap between insertions) dates from the typing
-- speed era. Nothing reads it any more and new code no longer writes it.
-- Step 1 of 2: make it optional so old and new function code both work while a
-- deploy is in progress. A later migration drops the column.
alter table public.drips alter column interval_seconds drop not null;
alter table public.drips alter column interval_seconds set default 0;
