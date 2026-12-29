-- Split Inventory read and edit access for Intake members on every plan.
-- Inventory viewing is available by default to Intake; edit requires inventory.manage.

CREATE OR REPLACE FUNCTION private.has_permission(p_isp_id text, p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
  v_role text;
  v_custom boolean;
  v_inventory_override boolean;
begin
  select m.role into v_role
  from public.isp_members m
  where m.user_id=(select auth.uid())
    and m.isp_id=p_isp_id
    and m.is_active
    and m.role in ('staff','intake','field')
  limit 1;

  if v_role is null then return false; end if;
  if p_permission like 'finance.%' and not private.has_plan_feature(p_isp_id,'finance') then return false; end if;

  if p_permission in ('inventory.view','inventory.manage') then
    if p_permission='inventory.view' then
      select sp.is_allowed into v_inventory_override
      from public.isp_members m
      join public.staff_permissions sp on sp.member_id=m.id
      where m.user_id=(select auth.uid())
        and m.isp_id=p_isp_id
        and m.is_active
        and sp.permission_key='inventory.manage'
      limit 1;
      if found and coalesce(v_inventory_override,false) then return true; end if;
    end if;
    select sp.is_allowed into v_inventory_override
    from public.isp_members m
    join public.staff_permissions sp on sp.member_id=m.id
    where m.user_id=(select auth.uid())
      and m.isp_id=p_isp_id
      and m.is_active
      and sp.permission_key=p_permission
    limit 1;
    if found then return coalesce(v_inventory_override,false); end if;
    return v_role='intake' and p_permission='inventory.view';
  end if;

  v_custom:=private.has_plan_feature(p_isp_id,'custom_permissions');
  if v_custom then
    return exists(
      select 1
      from public.isp_members m
      join public.staff_permissions sp on sp.member_id=m.id
      where m.user_id=(select auth.uid())
        and m.isp_id=p_isp_id
        and m.is_active
        and sp.permission_key=p_permission
        and sp.is_allowed
    );
  end if;

  return case v_role
    when 'intake' then p_permission in ('customers.view','customers.create','customers.update','tickets.view','tickets.create','tickets.update')
    when 'field' then p_permission in ('tickets.view','tickets.update')
    else false
  end;
end;
$function$;

-- Admins can manage only the two Inventory permissions on non-Enterprise plans.
DROP POLICY IF EXISTS staff_permissions_manage_tenant ON public.staff_permissions;
CREATE POLICY staff_permissions_manage_tenant
ON public.staff_permissions
FOR ALL
TO authenticated
USING (
  (select private.is_platform_owner())
  OR (
    (select private.is_admin_of_member(member_id))
    AND (
      permission_key IN ('inventory.view','inventory.manage')
      OR EXISTS (
        SELECT 1 FROM public.isp_members m
        WHERE m.id=staff_permissions.member_id
          AND private.has_plan_feature(m.isp_id,'custom_permissions')
      )
    )
  )
)
WITH CHECK (
  (select private.is_platform_owner())
  OR (
    (select private.is_admin_of_member(member_id))
    AND (
      permission_key IN ('inventory.view','inventory.manage')
      OR EXISTS (
        SELECT 1 FROM public.isp_members m
        WHERE m.id=staff_permissions.member_id
          AND private.has_plan_feature(m.isp_id,'custom_permissions')
      )
    )
  )
);

-- Intake View permission grants read access to Field stock, ONU serials and history.
DROP POLICY IF EXISTS field_inventory_stock_select_tenant ON public.field_inventory_stock;
CREATE POLICY field_inventory_stock_select_tenant
ON public.field_inventory_stock
FOR SELECT
TO authenticated
USING (
  (select private.is_platform_owner())
  OR (select private.has_isp_role(isp_id,ARRAY['admin']::text[]))
  OR (
    (select private.has_permission(isp_id,'inventory.view'))
    AND NOT (select private.has_isp_role(isp_id,ARRAY['field']::text[]))
  )
  OR EXISTS (
    SELECT 1 FROM public.isp_members m
    WHERE m.id=field_inventory_stock.field_member_id
      AND m.user_id=(select auth.uid())
      AND m.is_active
      AND m.role='field'
  )
);

DROP POLICY IF EXISTS inventory_movements_select_tenant ON public.inventory_movements;
CREATE POLICY inventory_movements_select_tenant
ON public.inventory_movements
FOR SELECT
TO authenticated
USING (
  (select private.is_platform_owner())
  OR (select private.has_isp_role(isp_id,ARRAY['admin']::text[]))
  OR (
    (select private.has_permission(isp_id,'inventory.view'))
    AND NOT (select private.has_isp_role(isp_id,ARRAY['field']::text[]))
  )
  OR EXISTS (
    SELECT 1 FROM public.isp_members m
    WHERE m.id=inventory_movements.field_member_id
      AND m.user_id=(select auth.uid())
      AND m.is_active
      AND m.role='field'
  )
);

DROP POLICY IF EXISTS inventory_serials_select_tenant ON public.inventory_serials;
CREATE POLICY inventory_serials_select_tenant
ON public.inventory_serials
FOR SELECT
TO authenticated
USING (
  (select private.is_platform_owner())
  OR (select private.has_isp_role(isp_id,ARRAY['admin']::text[]))
  OR (
    (select private.has_permission(isp_id,'inventory.view'))
    AND NOT (select private.has_isp_role(isp_id,ARRAY['field']::text[]))
  )
  OR EXISTS (
    SELECT 1 FROM public.isp_members m
    WHERE m.id=inventory_serials.field_member_id
      AND m.user_id=(select auth.uid())
      AND m.is_active
      AND m.role='field'
  )
);

-- The Intake View permission may inspect all Field stock balances for its own ISP.
CREATE OR REPLACE FUNCTION private.admin_inventory_field_stock(p_isp_id text)
RETURNS TABLE(field_member_id uuid, field_name text, inventory_id uuid, item_name text, category text, unit text, quantity integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  select fs.field_member_id,
         coalesce(p.display_name,u.email,'Field Staff'),
         fs.inventory_id,i.item_name,i.category,i.unit,fs.quantity
  from public.field_inventory_stock fs
  join public.inventory i on i.id=fs.inventory_id
  join public.isp_members m on m.id=fs.field_member_id
  left join public.profiles p on p.id=m.user_id
  left join auth.users u on u.id=m.user_id
  where fs.isp_id=p_isp_id
    and (
      (select private.is_platform_owner())
      or (select private.has_isp_role(p_isp_id,ARRAY['admin']::text[]))
      or (select private.has_permission(p_isp_id,'inventory.view'))
    )
  order by coalesce(p.display_name,u.email,'Field Staff'),i.item_name;
$function$;

-- Privileged inventory write RPCs require Inventory Edit (or Admin/Owner).
DO $block$
DECLARE
  v_def text;
  v_old text := 'if not (select private.is_platform_owner()) and not (select private.has_isp_role(%ISP%,array[''admin'']::text[])) then raise exception ''ISP Admin permission required''; end if;';
  v_new text;
BEGIN
  SELECT pg_get_functiondef('private.inventory_create_item(text,text,text,text,text,integer)'::regprocedure) INTO v_def;
  v_new := replace(v_old,'%ISP%','p_isp_id');
  IF position(v_new in v_def)=0 THEN RAISE EXCEPTION 'Could not locate create-item authorization guard'; END IF;
  v_def := replace(v_def,v_new,'if not (select private.is_platform_owner()) and not (select private.has_isp_role(p_isp_id,array[''admin'']::text[])) and not (select private.has_permission(p_isp_id,''inventory.manage'')) then raise exception ''Inventory Edit permission required''; end if;');
  EXECUTE v_def;

  SELECT pg_get_functiondef('private.inventory_move_stock(uuid,text,integer,text,uuid,text[])'::regprocedure) INTO v_def;
  v_new := replace(v_old,'%ISP%','v_item.isp_id');
  IF position(v_new in v_def)=0 THEN RAISE EXCEPTION 'Could not locate stock-movement authorization guard'; END IF;
  v_def := replace(v_def,v_new,'if not (select private.is_platform_owner()) and not (select private.has_isp_role(v_item.isp_id,array[''admin'']::text[])) and not (select private.has_permission(v_item.isp_id,''inventory.manage'')) then raise exception ''Inventory Edit permission required''; end if;');
  EXECUTE v_def;

  SELECT pg_get_functiondef('private.inventory_update_item(uuid,text,text,text,text,integer,text)'::regprocedure) INTO v_def;
  v_new := replace(v_old,'%ISP%','v_item.isp_id');
  IF position(v_new in v_def)=0 THEN RAISE EXCEPTION 'Could not locate item-update authorization guard'; END IF;
  v_def := replace(v_def,v_new,'if not (select private.is_platform_owner()) and not (select private.has_isp_role(v_item.isp_id,array[''admin'']::text[])) and not (select private.has_permission(v_item.isp_id,''inventory.manage'')) then raise exception ''Inventory Edit permission required''; end if;');
  EXECUTE v_def;
END;
$block$;
