-- SAT 练习网站：管理员和模考题库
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

-- 3. 把你自己设成管理员
-- 先在 Authentication → Users → Add user → Create new user 建好账号（勾选 Auto Confirm User），
-- 再把下面的邮箱换成你的，去掉开头的 -- 后单独运行这一行：
-- insert into public.admins (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;
