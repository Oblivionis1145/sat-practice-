-- 试点账号的权限测试（在本地 PostgreSQL 上跑，不碰真实数据库）
-- 用法：
--   createdb pilot_test
--   psql -d pilot_test -f dev-tests/pilot/rls.sql     （会先建一个模拟 Supabase 的 auth 结构，再运行 supabase/setup.sql）
-- 每段前面的 \echo 写了预期结果。
\set ON_ERROR_STOP 1
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
create schema auth; grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a','admin@x'),('00000000-0000-0000-0000-000000000001','p01@d'),('00000000-0000-0000-0000-000000000002','p02@d'),('00000000-0000-0000-0000-000000000003','p03@d'),('00000000-0000-0000-0000-000000000009','rando@d');
grant all on all tables in schema public to anon, authenticated; -- 模拟 Supabase 默认给 public 表的权限（在 setup.sql 之后再执行一次）
\ir ../../supabase/setup.sql
grant all on all tables in schema public to anon, authenticated;
\set ON_ERROR_STOP 0
insert into public.admins values ('00000000-0000-0000-0000-00000000000a');
insert into public.pilot_students (user_id,pilot_id) values ('00000000-0000-0000-0000-000000000001','P01'),('00000000-0000-0000-0000-000000000002','P02');
insert into public.pilot_students (user_id,pilot_id,active) values ('00000000-0000-0000-0000-000000000003','P03',false);
set role authenticated;
-- P01 inserts own
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
\echo '== P01 insert own (expect INSERT 0 1)'
insert into public.pilot_attempts (id,question_id,is_correct,created_at) values ('11111111-0000-0000-0000-000000000001','m-1',true,'2026-12-01');
\echo '== P01 duplicate upload (expect INSERT 0 0)'
insert into public.pilot_attempts (id,question_id,is_correct) values ('11111111-0000-0000-0000-000000000001','m-1',true) on conflict (id) do nothing;
\echo '== P01 insert as P02 (expect RLS error)'
insert into public.pilot_attempts (id,user_id,question_id,is_correct) values (gen_random_uuid(),'00000000-0000-0000-0000-000000000002','m-1',true);
\echo '== P01 bad difficulty (expect check error)'
insert into public.pilot_attempts (id,question_id,is_correct,difficulty) values (gen_random_uuid(),'m-1',true,'x');
\echo '== P01 update own (expect permission denied, or 0 rows with Supabase default grants)'
update public.pilot_attempts set is_correct=false;
\echo '== P01 delete (expect permission denied, or 0 rows with Supabase default grants)'
delete from public.pilot_attempts;
\echo '== P01 makes self active / insert pilot row (expect denied / 0 rows)'
insert into public.pilot_students (user_id,pilot_id) values ('00000000-0000-0000-0000-000000000009','P09');
update public.pilot_students set active=true;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
insert into public.pilot_attempts (id,question_id,is_correct) values ('22222222-0000-0000-0000-000000000001','m-2',false);
\echo '== P02 sees only own attempts (expect 1 row, m-2) and own pilot row'
select question_id from public.pilot_attempts;
select pilot_id from public.pilot_students;
\echo '== P02 tries to overwrite P01 row id via upsert do nothing (expect INSERT 0 0, P01 row unchanged)'
insert into public.pilot_attempts (id,question_id,is_correct) values ('11111111-0000-0000-0000-000000000001','HACK',false) on conflict (id) do nothing;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
\echo '== P03 inactive insert (expect RLS error)'
insert into public.pilot_attempts (id,question_id,is_correct) values (gen_random_uuid(),'m-3',true);
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000009';
\echo '== non-pilot insert (expect RLS error); sees nothing'
insert into public.pilot_attempts (id,question_id,is_correct) values (gen_random_uuid(),'m-9',true);
select count(*) from public.pilot_attempts;
set role anon; reset request.jwt.claim.sub;
\echo '== anon read (expect permission denied, or 0 rows with Supabase default grants)'
select count(*) from public.pilot_attempts;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
\echo '== admin sees all (expect 2 rows, P01 m-1 true, created_at kept)'
select question_id,is_correct,created_at::date from public.pilot_attempts order by question_id;
select pilot_id,active from public.pilot_students order by 1;
\echo '== admin deactivates P02 via update'
update public.pilot_students set active=false where pilot_id='P02';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
\echo '== P02 now blocked (expect RLS error)'
insert into public.pilot_attempts (id,question_id,is_correct) values (gen_random_uuid(),'m-2b',true);
\echo '== 错因：P01 记自己的（expect INSERT 0 1 twice）'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.pilot_error_reports (id,question_id,attempt_id,reason) values ('33333333-0000-0000-0000-000000000001','m-1','11111111-0000-0000-0000-000000000001','english_comprehension');
insert into public.pilot_error_reports (id,question_id,reason) values ('33333333-0000-0000-0000-000000000002','m-1',null);
\echo '== 错因：未知值（expect check error）'
insert into public.pilot_error_reports (id,question_id,reason) values (gen_random_uuid(),'m-1','lazy');
\echo '== 错因：冒充别人（expect RLS error）'
insert into public.pilot_error_reports (id,user_id,question_id,reason) values (gen_random_uuid(),'00000000-0000-0000-0000-000000000003','m-1','knowledge_gap');
\echo '== 错因：改或删（expect permission denied, or 0 rows with Supabase default grants）'
update public.pilot_error_reports set reason='knowledge_gap';
delete from public.pilot_error_reports;
\echo '== 错因：P03（已停用）写入（expect RLS error）'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into public.pilot_error_reports (id,question_id,reason) values (gen_random_uuid(),'m-3','knowledge_gap');
\echo '== 错因：P03 看不到 P01 的（expect 0）'
select count(*) from public.pilot_error_reports;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
\echo '== 错因：管理员看到 2 行'
select question_id, reason from public.pilot_error_reports order by created_at, id;
