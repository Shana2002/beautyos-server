-- Continue phase 5 without affecting its settlement and report totals.
begin;
set local role bos_runtime;
set local beautyos.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
do $$
declare
  staff text:=current_setting('beautyos.claims');
  admin text:='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
  original jsonb:=public.transaction_history('bills','FT 580241')->0;
  invoice jsonb:=original->'id';
  service jsonb:=original#>'{lines,0,id}';
  oil jsonb:=public.catalog_snapshot()#>'{items,0,id}';
  req jsonb:=jsonb_build_object('invoice_id',invoice,'category','duplicate','reason','Added twice',
    'credit_count',1,'amount_cents',210000,'lines',jsonb_build_array(jsonb_build_object('line_id',service,'quantity',1)));
  k uuid:=gen_random_uuid();
  d uuid:=gen_random_uuid();
  proposal uuid;
  decision jsonb;
  updated jsonb;
  product jsonb;
  drawer jsonb:=public.drawer_status()->'session';
begin
  assert original->'corrections'='[]'::jsonb;
  begin perform from salon.bill_corrections; assert false; exception when insufficient_privilege then null; end;
  begin perform public.request_bill_correction(k,req||'{"reason":"  "}'); assert false;
    exception when check_violation then null; end;
  begin perform public.request_bill_correction(k,req||'{"amount_cents":1}'); assert false;
    exception when raise_exception then assert sqlerrm like 'Check the proposed%'; end;
  begin perform public.request_bill_correction(k,jsonb_set(req,'{lines,0,quantity}','2')); assert false;
    exception when raise_exception then assert sqlerrm like 'Check the items%'; end;
  begin perform public.request_bill_correction(k,jsonb_set(req,'{lines,0,line_id}',original#>'{lines,1,id}')); assert false;
    exception when raise_exception then assert sqlerrm like 'Check the items%'; end;
  begin perform public.request_bill_correction(k,jsonb_set(req,'{lines}',(req->'lines')||(req->'lines'))); assert false;
    exception when raise_exception then assert sqlerrm like 'Check the items%'; end;
  perform set_config('beautyos.claims',admin,true);
  begin perform public.request_bill_correction(k,req); assert false;
    exception when insufficient_privilege then null; end;
  begin perform public.request_bill_correction(k,jsonb_set(req,'{invoice_id}',public.transaction_history('bills','RACE')#>'{0,id}')); assert false;
    exception when raise_exception then assert sqlerrm like 'Wait for payment%'; end;
  perform set_config('beautyos.claims',staff,true);
  proposal:=public.request_bill_correction(k,req);
  assert proposal=public.request_bill_correction(k,req);
  begin perform public.request_bill_correction(k,req||'{"reason":"Changed"}'); assert false;
    exception when invalid_parameter_value then null; end;
  begin perform public.request_bill_correction(gen_random_uuid(),req); assert false;
    exception when raise_exception then assert sqlerrm like 'This bill already%'; end;
  updated:=public.transaction_history('bills','FT 580241')->0;
  assert updated#>>'{corrections,0,state}'='pending' and updated->'credits'=original->'credits';
  decision:=jsonb_build_object('invoice_id',invoice,'correction_id',proposal,'action','approve','note','Checked receipt');
  begin perform public.decide_bill_correction(d,decision); assert false;
    exception when insufficient_privilege then null; end;
  perform set_config('beautyos.claims',admin,true);
  begin perform public.decide_bill_correction(d,decision||'{"note":" "}'); assert false;
    exception when check_violation then null; end;
  begin perform public.decide_bill_correction(d,decision||jsonb_build_object('returns',jsonb_build_object(service#>>'{}',1))); assert false;
    exception when raise_exception then assert sqlerrm like 'Check the credit%'; end;
  assert public.decide_bill_correction(d,decision||'{"source":"bank","amount_cents":1}')=proposal;
  assert public.decide_bill_correction(d,decision||'{"source":"bank","amount_cents":1}')=proposal;
  begin perform public.decide_bill_correction(gen_random_uuid(),decision); assert false;
    exception when raise_exception then assert sqlerrm like 'Correction no longer%'; end;
  perform set_config('beautyos.claims',staff,true);
  updated:=public.transaction_history('bills','FT 580241')->0;
  assert updated->'lines'=original->'lines' and updated->'total_cents'=original->'total_cents';
  assert updated#>>'{corrections,0,state}'='approved' and updated#>>'{corrections,0,reviewed_by}'='Studio owner';
  assert jsonb_array_length(updated->'credits')=2 and exists(
    select from jsonb_array_elements(updated->'credits') where value->'id'=updated#>'{corrections,0,credit_id}'
      and value->>'amount_cents'='210000' and value->>'source' is null);
  assert public.drawer_status()->'session'->'expected_cents'=drawer->'expected_cents';
  req:=req||'{"category":"customer","credit_count":2,"amount_cents":0,"lines":[],"reason":"Check customer"}';
  proposal:=public.request_bill_correction(gen_random_uuid(),req);
  perform set_config('beautyos.claims',admin,true);
  perform public.decide_bill_correction(gen_random_uuid(),decision||jsonb_build_object('correction_id',proposal,'action','reject'));
  assert exists(select from jsonb_array_elements(public.transaction_history('bills','FT 580241')#>'{0,corrections}')
    where value->>'state'='rejected' and value->>'credit_id' is null);
  perform set_config('beautyos.claims',staff,true);
  proposal:=public.request_bill_correction(gen_random_uuid(),req);
  perform set_config('beautyos.claims',admin,true);
  perform public.decide_bill_correction(gen_random_uuid(),decision||jsonb_build_object('correction_id',proposal));
  assert public.transaction_history('bills','FT 580241')#>'{0,credits}'=updated->'credits';

  -- Approval is atomic with stock restoration. An intervening manual refund invalidates the request.
  perform set_config('beautyos.claims',staff,true);
  product:=public.issue_invoice(gen_random_uuid(),jsonb_build_object('tendered_cents',180000,
    'bill',jsonb_build_object('session_id',drawer->'id','version',gen_random_uuid(),
    'lines',jsonb_build_array(jsonb_build_object('item_id',oil,'list_cents',180000,'unit_cents',180000,'quantity',1)))));
  req:=jsonb_build_object('invoice_id',product->'id','category','item','reason','Wrong oil',
    'credit_count',0,'amount_cents',180000,'lines',jsonb_build_array(
      jsonb_build_object('line_id',product#>'{lines,0,id}','quantity',1,'returned',1)));
  proposal:=public.request_bill_correction(gen_random_uuid(),req);
  assert public.catalog_snapshot()#>>'{items,0,units}'='0';
  perform set_config('beautyos.claims',admin,true);
  decision:=decision||jsonb_build_object('invoice_id',product->'id','correction_id',proposal,
    'returns',jsonb_build_object(product#>>'{lines,0,id}',1));
  begin
    perform public.refund_sale(gen_random_uuid(),req);
    begin perform public.decide_bill_correction(gen_random_uuid(),decision); assert false;
      exception when raise_exception then assert sqlerrm like 'Credits changed%'; end;
    raise exception 'rollback manual refund';
  exception when raise_exception then assert sqlerrm='rollback manual refund'; end;
  perform public.decide_bill_correction(gen_random_uuid(),decision);
  assert public.catalog_snapshot()#>>'{items,0,units}'='1';
end $$;
set local role bos_owner;
do $$ begin
  assert (select count(*) from salon.bill_corrections)=4;
  assert (select count(*) from salon.audit_events where action='request_bill_correction')=4;
  assert (select count(*) from salon.audit_events where action='decide_bill_correction')=4;
  assert not exists(select from salon.money_moves m join salon.bill_corrections c on c.credit_id=m.credit_id);
end $$;
rollback;
