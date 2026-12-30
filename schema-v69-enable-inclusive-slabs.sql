-- Apply after schema-v68 when the Host has reviewed the inclusive buffers.
-- The application feature flag remains the final rollout switch.
begin;
update public.host_inclusive_pricing_slabs
set enabled = true, version = version + 1, modified_at = now()
where destination_group in ('IN', 'GLOBAL') and enabled = false;
commit;
