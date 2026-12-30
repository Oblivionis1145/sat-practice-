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
\echo '== 偏好：P01 写自己的一行（expect INSERT 0 1），再改（expect UPDATE 1）'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.user_preferences (ui_language,explanation_language,vocabulary_language,onboarding_completed) values ('zh','both','both',true);
update public.user_preferences set explanation_language='zh';
\echo '== 偏好：将来的 updated_at 被改成服务器时间（expect f）'
update public.user_preferences set updated_at = now() + interval '3 days';
select updated_at > now() + interval '1 hour' as in_future from public.user_preferences;
\echo '== 偏好：非法值（expect check error）'
update public.user_preferences set ui_language='fr';
\echo '== 偏好：替别人写（expect RLS error）'
insert into public.user_preferences (user_id,ui_language) values ('00000000-0000-0000-0000-000000000002','zh');
\echo '== 偏好：P02 看不到、改不了 P01 的（expect 0 rows / UPDATE 0），删不了自己的（expect DELETE 0）'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select count(*) from public.user_preferences;
update public.user_preferences set ui_language='en';
insert into public.user_preferences (ui_language) values ('en');
delete from public.user_preferences;
\echo '== 偏好：管理员看到 2 行，P01 是 zh/zh/both'
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select ui_language,explanation_language,vocabulary_language,onboarding_completed from public.user_preferences order by ui_language desc;
\echo '== 语言记录：P01 写自己的（expect INSERT 0 1），非法 event（expect check error），P03 停用（expect RLS error）'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.pilot_language_events (id,event,language,trigger,question_id,source) values (gen_random_uuid(),'explanation_view','zh','toggle','m-1','practice');
insert into public.pilot_language_events (id,event,language) values (gen_random_uuid(),'level_guess','zh');
update public.pilot_language_events set language='en';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
insert into public.pilot_language_events (id,event,language) values (gen_random_uuid(),'vocab_view','zh');
\echo '== 语言记录：P02 看不到 P01 的（expect 0），管理员看到 1 行 zh'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select count(*) from public.pilot_language_events;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select event, language from public.pilot_language_events;

-- ===== 第 12 部分（数据完整性）：用断言写，任何一条不符合预期都会报错停下，最后打印 ALL INTEGRITY RLS CHECKS PASSED =====
\set ON_ERROR_STOP 1
reset role;
create or replace function pg_temp.expect_fail(sql text, what text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then return; end;
  raise exception 'expected failure but it succeeded: %', what;
end $$;
create or replace function pg_temp.expect(cond boolean, what text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'check failed: %', what; end if; end $$;
grant execute on all functions in schema pg_temp to authenticated;
set role authenticated;

-- 12a. 查词次数可以是 null；source = 'review' 合法，别的值不合法
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.pilot_attempts (id,question_id,source,is_correct) values ('11111111-0000-0000-0000-0000000000a1','m-2','mock',true);
insert into public.pilot_attempts (id,question_id,source,is_correct,vocabulary_lookup_count) values ('11111111-0000-0000-0000-0000000000a2','m-1','review',true,2);
select pg_temp.expect((select vocabulary_lookup_count is null from public.pilot_attempts where id='11111111-0000-0000-0000-0000000000a1'), 'missing lookup count stays null');
select pg_temp.expect_fail($$insert into public.pilot_attempts (id,question_id,source,is_correct) values (gen_random_uuid(),'m-1','other',true)$$, 'unknown source');

-- 12b. 模考成绩
insert into public.pilot_mock_results (id,test_file,kind,sections,items,question_count,correct_count,created_at)
  values ('22222222-0000-0000-0000-000000000001','diagnostic-math.json','diagnostic','{"math":{"c1":1,"n1":2}}','[{"q":"m-1","sec":"math","mod":"m1","n":1},{"q":"m-2","sec":"math","mod":"m1","n":2}]',2,1,'2026-12-01');
insert into public.pilot_mock_results (id,test_file,kind,sections,items,question_count,correct_count)
  values ('22222222-0000-0000-0000-000000000001','x','full','{}','[{"q":"m-1"}]',1,1) on conflict (id) do nothing;
select pg_temp.expect((select count(*) = 1 from public.pilot_mock_results), 'duplicate mock result upload ignored');
select pg_temp.expect_fail($$insert into public.pilot_mock_results (id,user_id,test_file,kind,sections,items,question_count,correct_count) values (gen_random_uuid(),'00000000-0000-0000-0000-000000000002','x','full','{}','[{"q":"a"}]',1,0)$$, 'P01 writes mock result as P02');
select pg_temp.expect_fail($$insert into public.pilot_mock_results (id,test_file,kind,sections,items,question_count,correct_count) values (gen_random_uuid(),'x','full','{}','[{"q":"a"}]',1,2)$$, 'correct_count > question_count');
select pg_temp.expect_fail($$insert into public.pilot_mock_results (id,test_file,kind,sections,items,question_count,correct_count) values (gen_random_uuid(),'x','full','{}','[]',1,0)$$, 'empty items');
update public.pilot_mock_results set correct_count = 2;
delete from public.pilot_mock_results;
select pg_temp.expect((select correct_count = 1 from public.pilot_mock_results where id='22222222-0000-0000-0000-000000000001'), 'mock results cannot be changed or deleted');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect((select count(*) = 0 from public.pilot_mock_results), 'P02 cannot read P01 mock results');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select pg_temp.expect_fail($$insert into public.pilot_mock_results (id,test_file,kind,sections,items,question_count,correct_count) values (gen_random_uuid(),'x','full','{}','[{"q":"a"}]',1,0)$$, 'inactive pilot writes mock result');

-- 12c. 单词本记录
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.pilot_vocab_events (id,action,word,en) values ('33333333-0000-0000-0000-000000000001','add','candid','frank');
insert into public.pilot_vocab_events (id,action,word,question_id) values (gen_random_uuid(),'link','candid','m-1');
select pg_temp.expect_fail($$insert into public.pilot_vocab_events (id,action,word) values (gen_random_uuid(),'forget','candid')$$, 'unknown vocab action');
select pg_temp.expect_fail($$insert into public.pilot_vocab_events (id,user_id,action,word) values (gen_random_uuid(),'00000000-0000-0000-0000-000000000002','add','x')$$, 'P01 writes vocab as P02');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect((select count(*) = 0 from public.pilot_vocab_events), 'P02 cannot read P01 vocab');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select pg_temp.expect_fail($$insert into public.pilot_vocab_events (id,action,word) values (gen_random_uuid(),'add','x')$$, 'inactive pilot writes vocab');

-- 12d. 学习设置
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.user_study_settings (exam_date,target_score,goals,scores,updated_at) values ('2027-03-06',1450,'{"daily":[]}','[{"id":"s1","rw":700,"math":720}]','2099-01-01');
select pg_temp.expect((select updated_at <= now() from public.user_study_settings), 'future updated_at clamped to server time');
select pg_temp.expect_fail($$update public.user_study_settings set target_score = 1455$$, 'target score not a multiple of 10');
select pg_temp.expect_fail($$insert into public.user_study_settings (user_id,target_score) values ('00000000-0000-0000-0000-000000000002',1400)$$, 'P01 writes settings as P02');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect((select count(*) = 0 from public.user_study_settings), 'P02 cannot read P01 settings');
update public.user_study_settings set target_score = 400;
delete from public.user_study_settings;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select pg_temp.expect((select target_score = 1450 from public.user_study_settings), 'P02 cannot change or delete P01 settings');

-- 13. 复盘状态
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.pilot_review_events (id,question_id,action) values ('44444444-0000-0000-0000-000000000001','m-1','started');
insert into public.pilot_review_events (id,question_id,action,status,due_at) values ('44444444-0000-0000-0000-000000000002','m-1','finished','reviewed','2027-01-03');
insert into public.pilot_review_events (id,question_id,action,status) values ('44444444-0000-0000-0000-000000000002','m-1','finished','needs') on conflict (id) do nothing;
insert into public.pilot_review_events (id,question_id,action,undoes) values (gen_random_uuid(),'m-1','undone','44444444-0000-0000-0000-000000000002');
insert into public.pilot_review_events (id,question_id,action) values (gen_random_uuid(),'m-1','verified');
select pg_temp.expect_fail($$insert into public.pilot_review_events (id,question_id,action) values (gen_random_uuid(),'m-1','mastered')$$, 'unknown review action');
select pg_temp.expect_fail($$insert into public.pilot_review_events (id,question_id,action) values (gen_random_uuid(),'m-1','finished')$$, 'finished without status');
select pg_temp.expect_fail($$insert into public.pilot_review_events (id,question_id,action,status) values (gen_random_uuid(),'m-1','started','reviewed')$$, 'started with status');
select pg_temp.expect_fail($$insert into public.pilot_review_events (id,question_id,action) values (gen_random_uuid(),'m-1','undone')$$, 'undone without target');
select pg_temp.expect_fail($$insert into public.pilot_review_events (id,user_id,question_id,action) values (gen_random_uuid(),'00000000-0000-0000-0000-000000000002','m-1','started')$$, 'P01 writes review as P02');
update public.pilot_review_events set status = 'needs' where action = 'finished';
delete from public.pilot_review_events;
select pg_temp.expect((select count(*) = 4 from public.pilot_review_events) and (select status = 'reviewed' from public.pilot_review_events where id='44444444-0000-0000-0000-000000000002'), 'review events cannot be changed or deleted');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect((select count(*) = 0 from public.pilot_review_events), 'P02 cannot read P01 review events');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select pg_temp.expect_fail($$insert into public.pilot_review_events (id,question_id,action) values (gen_random_uuid(),'m-1','started')$$, 'inactive pilot writes review event');

-- 管理员能看到所有人的
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect((select count(*) = 4 from public.pilot_review_events) and (select count(*) = 1 from public.pilot_mock_results) and (select count(*) = 2 from public.pilot_vocab_events) and (select count(*) = 1 from public.user_study_settings), 'admin reads all');
-- 没登录（anon）什么都读不到也写不了（Supabase 默认给 anon 表权限，靠 RLS 挡住）
reset role; set role anon; set request.jwt.claim.sub = '';
select pg_temp.expect((select count(*) = 0 from public.pilot_review_events) and (select count(*) = 0 from public.pilot_mock_results) and (select count(*) = 0 from public.pilot_vocab_events) and (select count(*) = 0 from public.user_study_settings), 'anon reads nothing');
select pg_temp.expect_fail($$insert into public.pilot_vocab_events (id,action,word) values (gen_random_uuid(),'add','x')$$, 'anon writes vocab');
select pg_temp.expect_fail($$insert into public.pilot_review_events (id,question_id,action) values (gen_random_uuid(),'m-1','started')$$, 'anon writes review event');
\echo 'ALL INTEGRITY RLS CHECKS PASSED'
