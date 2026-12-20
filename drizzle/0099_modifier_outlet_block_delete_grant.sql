-- Allow tombstone floor cleaner to purge expired rows from modifier_outlet_block.
SELECT solva_grant_app('modifier_outlet_block', 'DELETE');
