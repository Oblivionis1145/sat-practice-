-- KnowPath SAT 网站：管理员和模考题库
-- 用法：Supabase 控制台 → SQL Editor → New query，把整个文件粘进去，点 Run。重复运行也没关系。

-- 1. 管理员名单
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
drop policy if exists "admins can see themselves" on public.admins;
create policy "admins can see themselves" on public.admins
  for select to authenticated using (user_id = auth.uid());

-- 当前登录的人是不是管理员
create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- 2. 模考：每套题一行，整套题放在 data（格式和 web/tests/demo.json 一样）
create table if not exists public.mock_tests (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  title text not null,
  summary text not null default '',
  data jsonb not null,
  source text not null default 'original' check (source in ('original', 'licensed')),
  published boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.mock_tests enable row level security;

drop policy if exists "read published or admin" on public.mock_tests;
create policy "read published or admin" on public.mock_tests
  for select to anon, authenticated using (published or public.is_admin());
drop policy if exists "admin insert" on public.mock_tests;
create policy "admin insert" on public.mock_tests
  for insert to authenticated with check (public.is_admin());
drop policy if exists "admin update" on public.mock_tests;
create policy "admin update" on public.mock_tests
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin delete" on public.mock_tests;
create policy "admin delete" on public.mock_tests
  for delete to authenticated using (public.is_admin());

grant select on public.mock_tests to anon, authenticated;
grant insert, update, delete on public.mock_tests to authenticated;

create or replace function public.touch_mock_test()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
drop trigger if exists mock_tests_touch on public.mock_tests;
create trigger mock_tests_touch before insert or update on public.mock_tests
  for each row execute function public.touch_mock_test();

-- 3. 高频词：所有人都能看，只有管理员能改
create table if not exists public.vocab_words (
  word text primary key check (word ~ '^[a-z][a-z'' -]{0,47}$'),
  pos text not null default '' check (length(pos) <= 20),
  en text not null default '' check (length(en) <= 500),
  zh text not null default '' check (length(zh) <= 200),
  example text not null default '' check (length(example) <= 500),
  updated_at timestamptz not null default now()
);
alter table public.vocab_words enable row level security;
drop policy if exists "anyone can read words" on public.vocab_words;
create policy "anyone can read words" on public.vocab_words
  for select to anon, authenticated using (true);
drop policy if exists "admin insert words" on public.vocab_words;
create policy "admin insert words" on public.vocab_words
  for insert to authenticated with check (public.is_admin());
drop policy if exists "admin update words" on public.vocab_words;
create policy "admin update words" on public.vocab_words
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin delete words" on public.vocab_words;
create policy "admin delete words" on public.vocab_words
  for delete to authenticated using (public.is_admin());
grant select on public.vocab_words to anon, authenticated;
grant insert, update, delete on public.vocab_words to authenticated;

-- 4. 个人单词本（以后开放学生账号时用，跨设备同步）：每个人只能看到和修改自己的
create table if not exists public.user_words (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  word text not null check (length(word) between 1 and 48),
  pos text not null default '',
  en text not null default '',
  zh text not null default '',
  example text not null default '',
  added_at timestamptz not null default now(),
  primary key (user_id, word)
);
alter table public.user_words enable row level security;
drop policy if exists "own words" on public.user_words;
create policy "own words" on public.user_words
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.user_words to authenticated;

-- 5. 把你自己设成管理员
-- 先在 Authentication → Users → Add user → Create new user 建好账号（勾选 Auto Confirm User），
-- 再把下面的邮箱换成你的，去掉开头的 -- 后单独运行这一行：
-- insert into public.admins (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;

-- 6. 试点学生账号（Phase 0 验证用）
-- 不开放注册：账号只能由管理员在后台「试点学生」里创建（走云函数 pilot-admin，它用服务端密钥调 Supabase Auth）。
-- 每个学生一个独立账号，代号 P01–P99，不存姓名、学校、真实邮箱。代号和真人的对应表由管理员线下保管。
create table if not exists public.pilot_students (
  user_id uuid primary key references auth.users (id) on delete cascade,
  pilot_id text not null unique check (pilot_id ~ '^P[0-9]{2,3}$'),
  active boolean not null default true,
  note text not null default '' check (length(note) <= 200),
  created_at timestamptz not null default now()
);
alter table public.pilot_students enable row level security;
drop policy if exists "pilot sees self" on public.pilot_students;
create policy "pilot sees self" on public.pilot_students
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "admin updates pilots" on public.pilot_students;
create policy "admin updates pilots" on public.pilot_students
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
-- 新建和删除只走云函数（服务端密钥，不受 RLS 限制），所以这里不给 insert / delete 权限
grant select, update on public.pilot_students to authenticated;

-- 当前登录的人是不是在用的试点学生
create or replace function public.is_active_pilot()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.pilot_students where user_id = auth.uid() and active);
$$;
grant execute on function public.is_active_pilot() to authenticated;

-- 7. 试点作答记录：每次作答一行
-- id 由浏览器生成（crypto.randomUUID），重复上传同一条会被忽略（on conflict do nothing）。
-- 能力分不存在这里，由多次作答汇总计算。
-- 学生自我报告的错因不存在这里，存在下面的 pilot_error_reports（第 8 部分），和 simplified_question_result（平行题结果）分开，不互相推算。
create table if not exists public.pilot_attempts (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question_id text not null check (length(question_id) between 1 and 80),
  source text not null default 'practice' check (source in ('practice', 'mock')),
  section text check (section in ('reading_writing', 'math')),
  domain text check (length(domain) <= 60),
  skill text check (length(skill) <= 60),
  difficulty text check (difficulty in ('easy', 'medium', 'hard')),
  selected_answer text check (length(selected_answer) <= 40),
  is_correct boolean not null,
  time_spent_seconds integer check (time_spent_seconds between 0 and 86400),
  vocabulary_lookup_count integer not null default 0 check (vocabulary_lookup_count between 0 and 1000),
  translation_support_used boolean,
  simplified_question_result boolean,
  attempt_kind text not null default 'original' check (attempt_kind in ('original', 'simplified', 'retry')),
  parallel_of text check (length(parallel_of) <= 80),
  set_id text check (length(set_id) <= 60),
  created_at timestamptz not null default now(),   -- 学生作答的时间（浏览器时间，断网补传时也保留原时间）
  received_at timestamptz not null default now()   -- 服务器收到的时间
);
create index if not exists pilot_attempts_user_created on public.pilot_attempts (user_id, created_at);
alter table public.pilot_attempts enable row level security;
drop policy if exists "pilot inserts own attempts" on public.pilot_attempts;
create policy "pilot inserts own attempts" on public.pilot_attempts
  for insert to authenticated with check (user_id = auth.uid() and public.is_active_pilot());
drop policy if exists "pilot reads own attempts, admin reads all" on public.pilot_attempts;
create policy "pilot reads own attempts, admin reads all" on public.pilot_attempts
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
-- 学生不能修改或删除已经上传的作答（错因另存一张表，见第 8 部分）
grant select, insert on public.pilot_attempts to authenticated;
-- received_at 一律用服务器时间，不信任浏览器传来的值
create or replace function public.stamp_pilot_attempt()
returns trigger language plpgsql as $$
begin
  new.received_at := now();
  if new.created_at > now() + interval '1 day' then new.created_at := now(); end if;
  return new;
end;
$$;
drop trigger if exists pilot_attempts_stamp on public.pilot_attempts;
create trigger pilot_attempts_stamp before insert on public.pilot_attempts
  for each row execute function public.stamp_pilot_attempt();

-- 8. 试点错因（学生自我报告）：只追加，不修改
-- 学生在错题本里给一道错题选错因，或者改选，都是新加一行；同一个人同一道题以最新一行为准，以前的选择保留下来备查。
-- reason 为 null 表示学生取消了选择。attempt_id 指向被标记的那次作答（pilot_attempts.id），找不到时为 null。
-- 这是学生自己的判断，不是诊断结论；和平行题结果是两种证据，分析时分开看。
create table if not exists public.pilot_error_reports (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question_id text not null check (length(question_id) between 1 and 80),
  attempt_id uuid,
  reason text check (reason in ('english_comprehension', 'knowledge_gap', 'reasoning_mistake', 'other_unsure', 'time_pressure')),
  source text not null default 'mistakes' check (length(source) <= 30),
  created_at timestamptz not null default now(),   -- 学生选错因的时间（浏览器时间）
  received_at timestamptz not null default now()
);
create index if not exists pilot_error_reports_user_q on public.pilot_error_reports (user_id, question_id, created_at);
alter table public.pilot_error_reports enable row level security;
drop policy if exists "pilot inserts own reports" on public.pilot_error_reports;
create policy "pilot inserts own reports" on public.pilot_error_reports
  for insert to authenticated with check (user_id = auth.uid() and public.is_active_pilot());
drop policy if exists "pilot reads own reports, admin reads all" on public.pilot_error_reports;
create policy "pilot reads own reports, admin reads all" on public.pilot_error_reports
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
grant select, insert on public.pilot_error_reports to authenticated;
drop trigger if exists pilot_error_reports_stamp on public.pilot_error_reports;
create trigger pilot_error_reports_stamp before insert on public.pilot_error_reports
  for each row execute function public.stamp_pilot_attempt();

-- 9. 学习语言偏好：每个登录的人一行（网站界面、解析、单词三项分开设置）
-- 访客的偏好只存在浏览器里；试点学生登录后存在这里，换设备登录时以这里为准。
-- 设置只影响界面、解析和单词释义：SAT 题目、选项和限时模考永远是英文。
-- 没有这一行 = 还没完成首次设置，网站会弹出设置引导（已经建好的账号也一样）。
create table if not exists public.user_preferences (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  ui_language text not null default 'en' check (ui_language in ('en', 'zh')),
  explanation_language text not null default 'en' check (explanation_language in ('en', 'zh', 'both')),
  vocabulary_language text not null default 'en' check (vocabulary_language in ('en', 'both', 'zh')),
  onboarding_completed boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.user_preferences enable row level security;
drop policy if exists "read own prefs, admin reads all" on public.user_preferences;
create policy "read own prefs, admin reads all" on public.user_preferences
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "insert own prefs" on public.user_preferences;
create policy "insert own prefs" on public.user_preferences
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "update own prefs" on public.user_preferences;
create policy "update own prefs" on public.user_preferences
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- 不能删除，只能改
revoke delete on public.user_preferences from anon, authenticated;
grant select, insert, update on public.user_preferences to authenticated;
-- updated_at 用浏览器传来的修改时间（离线改的设置联网后才上传，靠它判断哪边更新），但不能超过服务器时间
create or replace function public.stamp_user_preferences()
returns trigger language plpgsql as $$
begin
  if new.updated_at is null or new.updated_at > now() then new.updated_at := now(); end if;
  return new;
end;
$$;
drop trigger if exists user_preferences_stamp on public.user_preferences;
create trigger user_preferences_stamp before insert or update on public.user_preferences
  for each row execute function public.stamp_user_preferences();

-- 10. 试点语言使用记录：只追加，不修改
-- 看解析时用的语言（按偏好自动显示 default / 学生自己切换 toggle）、查词时显示了哪种释义、首次设置是保存还是跳过。
-- 只是辅助证据：选中文、点开中文解析不代表英语不好，不进入能力判断。
create table if not exists public.pilot_language_events (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  event text not null check (event in ('explanation_view', 'vocab_view', 'preferences_set')),
  language text not null check (language in ('en', 'zh', 'both')),
  trigger text not null default 'default' check (trigger in ('default', 'toggle', 'save', 'skip')),
  question_id text check (length(question_id) <= 80),
  word text check (length(word) <= 60),
  source text not null default 'practice' check (length(source) <= 30),
  created_at timestamptz not null default now(),
  received_at timestamptz not null default now()
);
create index if not exists pilot_language_events_user_created on public.pilot_language_events (user_id, created_at);
alter table public.pilot_language_events enable row level security;
drop policy if exists "pilot inserts own language events" on public.pilot_language_events;
create policy "pilot inserts own language events" on public.pilot_language_events
  for insert to authenticated with check (user_id = auth.uid() and public.is_active_pilot());
drop policy if exists "pilot reads own language events, admin reads all" on public.pilot_language_events;
create policy "pilot reads own language events, admin reads all" on public.pilot_language_events
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
grant select, insert on public.pilot_language_events to authenticated;
drop trigger if exists pilot_language_events_stamp on public.pilot_language_events;
create trigger pilot_language_events_stamp before insert on public.pilot_language_events
  for each row execute function public.stamp_pilot_attempt();

-- =====================================================================
-- 11. 错题本新增错因「时间不够」（time_pressure）。可以重复运行。
--   2026-12-11 起：reasoning_mistake 在界面上显示为「粗心」（以前是「推理或计算出错」），分析时按日期分开看；
--   other_unsure（说不清）不再提供，旧记录保留。
-- =====================================================================
alter table public.pilot_error_reports drop constraint if exists pilot_error_reports_reason_check;
alter table public.pilot_error_reports add constraint pilot_error_reports_reason_check
  check (reason in ('english_comprehension', 'knowledge_gap', 'reasoning_mistake', 'other_unsure', 'time_pressure'));

-- =====================================================================
-- 12. 数据完整性（2026-12-11）
-- 12a. pilot_attempts：查词次数只在做题页量。没量过（模考）存 null，不当成 0
alter table public.pilot_attempts alter column vocabulary_lookup_count drop default;
alter table public.pilot_attempts alter column vocabulary_lookup_count drop not null;
-- 重做一道还没做对的错题记成 source = 'review'（错题复习记录），和普通练习分开
alter table public.pilot_attempts drop constraint if exists pilot_attempts_source_check;
alter table public.pilot_attempts add constraint pilot_attempts_source_check check (source in ('practice', 'mock', 'review'));

-- 12b. 试点模考成绩：每次交卷一行，只追加。
-- 不存估分（估分没校准过）：只存每科每个模块答对几道、第二模块走哪条路线、题目顺序。
-- 逐题作答在 pilot_attempts 里（source = 'mock'，set_id = 这一行的 id）。
create table if not exists public.pilot_mock_results (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  test_file text not null check (length(test_file) between 1 and 80),
  test_title text not null default '' check (length(test_title) <= 200),
  kind text not null check (kind in ('full', 'diagnostic')),
  -- { "reading_writing": { "route": "m2_harder" | "m2_easier" | null, "c1": 15, "n1": 27, "c2": 20, "n2": 27 }, ... }
  sections jsonb not null check (jsonb_typeof(sections) = 'object'),
  -- [{ "q": 题目 id, "sec": "math", "mod": "m1", "n": 1 }, ...] 交卷时的题目顺序
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 300),
  question_count integer not null check (question_count between 1 and 300),
  correct_count integer not null check (correct_count >= 0 and correct_count <= question_count),
  started_at timestamptz,                          -- 开始考试（浏览器时间）
  created_at timestamptz not null default now(),   -- 交卷时间（浏览器时间）
  received_at timestamptz not null default now()   -- 服务器收到的时间
);
create index if not exists pilot_mock_results_user_created on public.pilot_mock_results (user_id, created_at);
alter table public.pilot_mock_results enable row level security;
drop policy if exists "pilot inserts own mock results" on public.pilot_mock_results;
create policy "pilot inserts own mock results" on public.pilot_mock_results
  for insert to authenticated with check (user_id = auth.uid() and public.is_active_pilot());
drop policy if exists "pilot reads own mock results, admin reads all" on public.pilot_mock_results;
create policy "pilot reads own mock results, admin reads all" on public.pilot_mock_results
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
grant select, insert on public.pilot_mock_results to authenticated;
drop trigger if exists pilot_mock_results_stamp on public.pilot_mock_results;
create trigger pilot_mock_results_stamp before insert on public.pilot_mock_results
  for each row execute function public.stamp_pilot_attempt();

-- 12c. 试点单词本记录：只追加。加词、删词、改释义、单词和错题的关联都是一行，
-- 同一个词按时间顺序重放，最后一行决定现在的状态（换设备时用它恢复单词本）。
-- 旧的 user_words 表（第 4 部分）不用了，保留不删。
create table if not exists public.pilot_vocab_events (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  action text not null check (action in ('add', 'remove', 'link', 'unlink')),
  word text not null check (length(word) between 1 and 48),
  pos text check (length(pos) <= 20),
  en text check (length(en) <= 500),
  zh text check (length(zh) <= 200),
  example text check (length(example) <= 500),
  question_id text check (length(question_id) <= 80),   -- link / unlink：单词是从哪道错题存的
  source text not null default 'vocab' check (length(source) <= 30),
  created_at timestamptz not null default now(),
  received_at timestamptz not null default now()
);
create index if not exists pilot_vocab_events_user_created on public.pilot_vocab_events (user_id, created_at);
alter table public.pilot_vocab_events enable row level security;
drop policy if exists "pilot inserts own vocab events" on public.pilot_vocab_events;
create policy "pilot inserts own vocab events" on public.pilot_vocab_events
  for insert to authenticated with check (user_id = auth.uid() and public.is_active_pilot());
drop policy if exists "pilot reads own vocab events, admin reads all" on public.pilot_vocab_events;
create policy "pilot reads own vocab events, admin reads all" on public.pilot_vocab_events
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
grant select, insert on public.pilot_vocab_events to authenticated;
drop trigger if exists pilot_vocab_events_stamp on public.pilot_vocab_events;
create trigger pilot_vocab_events_stamp before insert on public.pilot_vocab_events
  for each row execute function public.stamp_pilot_attempt();

-- 12c-2. 单词本记录加同义词、分类（2026-12-19，Gary 同意）。学生自己填的同义词和分类也能跨设备同步
alter table public.pilot_vocab_events
  add column if not exists syn text check (length(syn) <= 200),
  add column if not exists cat text check (length(cat) <= 20);

-- 12d. 学习设置：每人一行（考试日期、目标分、学习目标、自己填的正式成绩）。
-- 和 user_preferences 一样：以修改时间（浏览器时间，不能超过服务器时间）较新的一边为准。
create table if not exists public.user_study_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  exam_date date,
  target_score integer check (target_score between 400 and 1600 and target_score % 10 = 0),
  goals jsonb check (goals is null or jsonb_typeof(goals) = 'object'),
  -- [{ id, date, kind, rw, math, note }]：学生自己填的正式考试 / Bluebook / PSAT 成绩
  scores jsonb not null default '[]' check (jsonb_typeof(scores) = 'array' and jsonb_array_length(scores) <= 200),
  hide_onboard boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.user_study_settings enable row level security;
drop policy if exists "read own study settings, admin reads all" on public.user_study_settings;
create policy "read own study settings, admin reads all" on public.user_study_settings
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "insert own study settings" on public.user_study_settings;
create policy "insert own study settings" on public.user_study_settings
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "update own study settings" on public.user_study_settings;
create policy "update own study settings" on public.user_study_settings
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke delete on public.user_study_settings from anon, authenticated;
grant select, insert, update on public.user_study_settings to authenticated;
drop trigger if exists user_study_settings_stamp on public.user_study_settings;
create trigger user_study_settings_stamp before insert or update on public.user_study_settings
  for each row execute function public.stamp_user_preferences();

-- 12e. 触发器函数固定 search_path（Supabase 安全检查的建议）
alter function public.stamp_pilot_attempt() set search_path = public;
alter function public.touch_mock_test() set search_path = public;
alter function public.stamp_user_preferences() set search_path = public;

-- =====================================================================
-- 13. 错题复盘状态（2026-12-30，Gary 同意加表）：只追加，换设备时用它恢复「待复盘 / 已复盘 / 需要再练」。可以重复运行。
--   started  开始复盘（学生打开一道还没复盘的错题）
--   finished 完成复盘。status：reviewed 已复盘 / needs 学生标了「需要再练」；due_at：约好哪天重做
--   undone   撤销一次 finished。undoes = 被撤销那条的 id；原来那条保留
--   verified 验证掌握：原题重做对，并且同技能另做对一道新题。created_at 是做到的时间
-- 一道题现在的状态 = 没被撤销的 finished 里最新的一条。「已掌握」由作答记录算，不靠 verified 这一条。
-- undoes 不设外键：两条记录可能分批上传（和 pilot_error_reports.attempt_id 一样）。
-- =====================================================================
create table if not exists public.pilot_review_events (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question_id text not null check (length(question_id) between 1 and 80),
  action text not null check (action in ('started', 'finished', 'undone', 'verified')),
  status text check (status in ('reviewed', 'needs')),
  due_at timestamptz,
  undoes uuid,
  created_at timestamptz not null default now(),   -- 学生操作的时间（浏览器时间）
  received_at timestamptz not null default now(),  -- 服务器收到的时间
  constraint pilot_review_events_finished_check check ((action = 'finished') = (status is not null)),
  constraint pilot_review_events_due_check check (due_at is null or action = 'finished'),
  constraint pilot_review_events_undoes_check check ((action = 'undone') = (undoes is not null))
);
create index if not exists pilot_review_events_user_created on public.pilot_review_events (user_id, created_at);
alter table public.pilot_review_events enable row level security;
drop policy if exists "pilot inserts own review events" on public.pilot_review_events;
create policy "pilot inserts own review events" on public.pilot_review_events
  for insert to authenticated with check (user_id = auth.uid() and public.is_active_pilot());
drop policy if exists "pilot reads own review events, admin reads all" on public.pilot_review_events;
create policy "pilot reads own review events, admin reads all" on public.pilot_review_events
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
revoke update, delete, truncate on public.pilot_review_events from anon, authenticated;
grant select, insert on public.pilot_review_events to authenticated;
drop trigger if exists pilot_review_events_stamp on public.pilot_review_events;
create trigger pilot_review_events_stamp before insert on public.pilot_review_events
  for each row execute function public.stamp_pilot_attempt();
