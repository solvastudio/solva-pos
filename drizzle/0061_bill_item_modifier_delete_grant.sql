-- MODIFIER_SET on an existing bill item replaces its modifier rows (delete + insert); the projection row needs DELETE.
SELECT solva_grant_app('bill_item_modifier', 'DELETE');
