-- Bingo Duel: run this entire file in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique,
  status text not null default 'waiting' check (status in ('waiting','playing','finished')),
  current_turn smallint not null default 1 check (current_turn in (1,2)),
  winner_id uuid,
  result text check (result in ('player1','player2','draw')),
  created_at timestamptz not null default now()
);
create table if not exists public.players (
  id uuid not null references auth.users(id) on delete cascade,
  game_id uuid not null references public.games(id) on delete cascade,
  slot smallint not null check (slot in (1,2)),
  display_name text not null,
  score integer not null default 0 check (score >= 0),
  board integer[],
  ready boolean not null default false,
  created_at timestamptz not null default now(),
  primary key(game_id, id),
  unique(game_id, slot)
);
create table if not exists public.moves (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  player_id uuid not null,
  number_called integer not null check (number_called between 1 and 25),
  move_number integer not null,
  created_at timestamptz not null default now(),
  unique(game_id, number_called),
  unique(game_id, move_number),
  foreign key(game_id, player_id) references public.players(game_id, id) on delete cascade
);
create table if not exists public.completed_lines (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  player_id uuid not null,
  line_key text not null,
  created_at timestamptz not null default now(),
  unique(game_id, player_id, line_key),
  foreign key(game_id, player_id) references public.players(game_id, id) on delete cascade
);
alter table public.games add constraint games_winner_fk foreign key (winner_id) references auth.users(id) on delete set null;

alter table public.games enable row level security;
alter table public.players enable row level security;
alter table public.moves enable row level security;
alter table public.completed_lines enable row level security;

create or replace function public.is_game_member(p_game_id uuid)
returns boolean language sql stable security definer set search_path=public,auth as $$
  select exists(select 1 from public.players p where p.game_id=p_game_id and p.id=auth.uid())
$$;
grant execute on function public.is_game_member(uuid) to authenticated;

drop policy if exists "players can read own games" on public.games;
create policy "players can read own games" on public.games for select to authenticated using (public.is_game_member(id));
drop policy if exists "players can read room players" on public.players;
create policy "players can read room players" on public.players for select to authenticated using (public.is_game_member(game_id));
drop policy if exists "players can read room moves" on public.moves;
create policy "players can read room moves" on public.moves for select to authenticated using (public.is_game_member(game_id));
drop policy if exists "players can read completed lines" on public.completed_lines;
create policy "players can read completed lines" on public.completed_lines for select to authenticated using (public.is_game_member(game_id));

create or replace function public.create_game(p_name text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_game public.games; v_code text;
begin
  if auth.uid() is null then raise exception 'Sign in is required'; end if;
  if exists(select 1 from public.players p join public.games g on g.id=p.game_id where p.id=auth.uid() and g.status <> 'finished') then raise exception 'You are already in an active game'; end if;
  loop
    v_code := upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
    exit when not exists(select 1 from public.games where room_code=v_code);
  end loop;
  insert into public.games(room_code) values(v_code) returning * into v_game;
  insert into public.players(id,game_id,slot,display_name) values(auth.uid(),v_game.id,1,left(coalesce(nullif(trim(p_name),''),'Player 1'),18));
  return jsonb_build_object('game_id',v_game.id,'room_code',v_game.room_code);
end $$;

create or replace function public.join_game(p_room_code text,p_name text)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_game public.games;
begin
  if auth.uid() is null then raise exception 'Sign in is required'; end if;
  select * into v_game from public.games where room_code=upper(trim(p_room_code)) for update;
  if not found then raise exception 'Room not found'; end if;
  if v_game.status <> 'waiting' then raise exception 'This room is no longer accepting players'; end if;
  if exists(select 1 from public.players where game_id=v_game.id and id=auth.uid()) then return jsonb_build_object('game_id',v_game.id); end if;
  if exists(select 1 from public.players p join public.games g on g.id=p.game_id where p.id=auth.uid() and g.status <> 'finished') then raise exception 'You are already in another active game'; end if;
  if exists(select 1 from public.players where game_id=v_game.id and slot=2) then raise exception 'Room is full'; end if;
  insert into public.players(id,game_id,slot,display_name) values(auth.uid(),v_game.id,2,left(coalesce(nullif(trim(p_name),''),'Player 2'),18));
  return jsonb_build_object('game_id',v_game.id);
end $$;

create or replace function public.save_board(p_board integer[])
returns void language plpgsql security definer set search_path=public,auth as $$
declare v_player public.players;
begin
  if auth.uid() is null then raise exception 'Sign in is required'; end if;
  if cardinality(p_board) <> 25 or (select count(distinct x) from unnest(p_board) x) <> 25 or (select min(x) from unnest(p_board) x) <> 1 or (select max(x) from unnest(p_board) x) <> 25 then raise exception 'Board must contain every number from 1 to 25 exactly once'; end if;
  select p.* into v_player from public.players p join public.games g on g.id=p.game_id where p.id=auth.uid() and g.status='waiting' order by p.created_at desc limit 1 for update of p;
  if not found then raise exception 'You are not in a game'; end if;
  if (select status from public.games where id=v_player.game_id) <> 'waiting' then raise exception 'Board can only be changed before the game starts'; end if;
  update public.players set board=p_board,ready=true where id=auth.uid() and game_id=v_player.game_id;
end $$;

create or replace function public.start_game(p_game_id uuid)
returns void language plpgsql security definer set search_path=public,auth as $$
declare v_game public.games;
begin
  select * into v_game from public.games where id=p_game_id for update;
  if not exists(select 1 from public.players where game_id=p_game_id and id=auth.uid() and slot=1) then raise exception 'Only the room creator can start the game'; end if;
  if (select count(*) from public.players where game_id=p_game_id) <> 2 then raise exception 'Waiting for the second player'; end if;
  if (select count(*) from public.players where game_id=p_game_id and ready and board is not null) <> 2 then raise exception 'Both players must save their boards first'; end if;
  if v_game.status <> 'waiting' then raise exception 'Game has already started'; end if;
  update public.games set status='playing',current_turn=1 where id=p_game_id;
end $$;

create or replace function public.make_move(p_number integer)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_game public.games; v_player public.players; v_move integer; v_awarded integer; v_p1 integer; v_p2 integer; v_result text; v_winner uuid;
begin
  if p_number < 1 or p_number > 25 then raise exception 'Choose a number between 1 and 25'; end if;
  select p.* into v_player from public.players p join public.games g on g.id=p.game_id where p.id=auth.uid() and g.status='playing' order by p.created_at desc limit 1;
  if not found then raise exception 'You are not in this game'; end if;
  select * into v_game from public.games where id=v_player.game_id for update;
  if v_game.status <> 'playing' then raise exception 'Game is not active'; end if;
  if v_game.current_turn <> v_player.slot then raise exception 'It is not your turn'; end if;
  if exists(select 1 from public.moves where game_id=v_game.id and number_called=p_number) then raise exception 'That number has already been called'; end if;
  select coalesce(max(move_number),0)+1 into v_move from public.moves where game_id=v_game.id;
  insert into public.moves(game_id,player_id,number_called,move_number) values(v_game.id,auth.uid(),p_number,v_move);

  -- Add each newly completed line for both boards. Unique line keys prevent repeat scoring.
  with all_lines as (
    select p.id as pid, 'R'||r::text as lk, array_agg(p.board[(r-1)*5+c] order by c) as nums
    from public.players p cross join generate_series(1,5) r cross join generate_series(1,5) c
    where p.game_id=v_game.id group by p.id,r
    union all
    select p.id, 'C'||c::text, array_agg(p.board[(r-1)*5+c] order by r)
    from public.players p cross join generate_series(1,5) r cross join generate_series(1,5) c
    where p.game_id=v_game.id group by p.id,c
    union all
    select p.id, 'D1', array_agg(p.board[(i-1)*6+1] order by i)
    from public.players p cross join generate_series(1,5) i where p.game_id=v_game.id group by p.id
    union all
    select p.id, 'D2', array_agg(p.board[(i-1)*4+5] order by i)
    from public.players p cross join generate_series(1,5) i where p.game_id=v_game.id group by p.id
  ), inserted as (
    insert into public.completed_lines(game_id,player_id,line_key)
    select v_game.id,l.pid,l.lk from all_lines l
    where not exists(select 1 from unnest(l.nums) as x(num) where not exists(select 1 from public.moves m where m.game_id=v_game.id and m.number_called=x.num))
    on conflict do nothing returning player_id
  ), awards as (select player_id,count(*)::int as points from inserted group by player_id)
  update public.players p set score=p.score+a.points from awards a where p.id=a.player_id and p.game_id=v_game.id;

  select score into v_p1 from public.players where game_id=v_game.id and slot=1;
  select score into v_p2 from public.players where game_id=v_game.id and slot=2;
  v_awarded := case when v_player.slot=1 then v_p1 else v_p2 end;
  if v_p1 >= 5 and v_p2 >= 5 then v_result := 'draw';
  elsif v_p1 >= 5 then v_result := 'player1';
  elsif v_p2 >= 5 then v_result := 'player2';
  else v_result := null; end if;
  if v_result is not null then
    if v_result='player1' then select id into v_winner from public.players where game_id=v_game.id and slot=1;
    elsif v_result='player2' then select id into v_winner from public.players where game_id=v_game.id and slot=2; end if;
    update public.games set status='finished',result=v_result,winner_id=v_winner where id=v_game.id;
  else
    update public.games set current_turn=case when current_turn=1 then 2 else 1 end where id=v_game.id;
  end if;
  return jsonb_build_object('player1_score',v_p1,'player2_score',v_p2,'result',v_result);
end $$;

create or replace function public.create_rematch(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_old public.games; v_new public.games; v_slot smallint; v_name text;
begin
  select * into v_old from public.games where id=p_game_id;
  if v_old.status <> 'finished' then raise exception 'The current game is not finished'; end if;
  select slot,display_name into v_slot,v_name from public.players where game_id=p_game_id and id=auth.uid();
  if not found then raise exception 'You are not a player in this game'; end if;
  if v_slot=1 then
    insert into public.games(room_code) values(upper(substr(replace(gen_random_uuid()::text,'-',''),1,6))) returning * into v_new;
    insert into public.players(id,game_id,slot,display_name) values(auth.uid(),v_new.id,1,v_name);
    return jsonb_build_object('game_id',v_new.id,'room_code',v_new.room_code);
  else
    raise exception 'Ask the original room creator to start the rematch';
  end if;
end $$;

-- Realtime subscriptions used by the client.
alter publication supabase_realtime add table public.games;
alter publication supabase_realtime add table public.players;
alter publication supabase_realtime add table public.moves;

grant usage on schema public to authenticated;
grant select on public.games, public.players, public.moves, public.completed_lines to authenticated;
grant execute on function public.create_game(text), public.join_game(text,text), public.save_board(integer[]), public.start_game(uuid), public.make_move(integer), public.create_rematch(uuid) to authenticated;
