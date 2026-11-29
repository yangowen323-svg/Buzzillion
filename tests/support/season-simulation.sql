create function pg_temp.simulate_first_bloom(users uuid[]) returns jsonb language plpgsql set timezone='UTC' as $$
declare
  beginning timestamptz:='2030-01-07 00:00:00+00';
  sim_season uuid;
  day_no int;
  pattern int;
  games_per_day int[]:=array[1,3,6];
  game_no int;
  played_at timestamptz;
  modes text[]:=array['classic','enhanced','classic','ranked','classic','private'];
  categories text[]:=array['Bees','Fields','Equipment','Items','Mobs and bosses','NPCs','Quests','Amulets','Stickers','Game mechanics'];
  game_mode text;
  c1 text;
  c2 text;
  correct int;
  total_xp int;
  xp int[]:=array[0,0,0];
  milestones10 int[]:=array[null,null,null]::int[];
  milestones25 int[]:=array[null,null,null]::int[];
  milestones50 int[]:=array[null,null,null]::int[];
begin
  insert into public.season_periods(name,starts_at,ends_at)
    values('Simulation',beginning,beginning+interval '60 days') returning id into sim_season;
  insert into public.season_rewards(season_id,level,cosmetic)
    select sim_season,level,cosmetic from public.season_rewards
    where season_id=(select id from public.season_periods where name='The First Bloom');
  for day_no in 1..60 loop
    played_at:=beginning+(day_no-1)*interval '1 day'+interval '12 hours';
    for pattern in 1..3 loop
      for game_no in 1..games_per_day[pattern] loop
        game_mode:=case when game_no=1 and day_no%2=0 then 'daily' else modes[1+(day_no+game_no)%6] end;
        correct:=4+(day_no*3+game_no*7)%4;
        c1:=categories[1+(day_no*3+game_no*2)%10];
        c2:=categories[1+(day_no*3+game_no*2+3)%10];
        perform public.season_add_xp(users[pattern],played_at,'simulation:'||day_no||':'||game_no,30);
        perform public.mission_record(users[pattern],game_mode,played_at,jsonb_build_object(
          'score',correct*(65+(day_no+game_no)%24),'rounds',case when game_mode='enhanced' then 10 else 7 end,
          'correct',case when game_mode='enhanced' then greatest(5,correct) else correct end,
          'rare',(day_no*3+game_no)%4,'streak',greatest(1,correct-(game_no%3)),
          'categories',jsonb_build_object(c1,correct/2,c2,correct-correct/2),
          'abilities',case when game_mode='enhanced' then 1+(day_no+game_no)%3 else 0 end));
      end loop;
      select p.xp into total_xp from public.season_progress p where p.season_id=sim_season and user_id=users[pattern];
      xp[pattern]:=total_xp;
      if xp[pattern]>=1000 then milestones10[pattern]:=coalesce(milestones10[pattern],day_no); end if;
      if xp[pattern]>=2500 then milestones25[pattern]:=coalesce(milestones25[pattern],day_no); end if;
      if xp[pattern]>=5000 then milestones50[pattern]:=coalesce(milestones50[pattern],day_no); end if;
    end loop;
  end loop;
  return (select jsonb_agg(jsonb_build_object('gamesPerDay',games_per_day[i],'xp',xp[i],
    'level10',milestones10[i],'level25',milestones25[i],'level50',milestones50[i]) order by i)
    from generate_subscripts(users,1) i);
end;
$$;
