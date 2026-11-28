create function pg_temp.simulate_rating() returns jsonb language plpgsql as $$
declare
  ratings integer[] := array_fill(1000,array[48]);
  placements integer[] := array_fill(0,array[48]);
  roster integer[]; performance double precision[]; changes integer[];
  a integer; b integer; i integer; j integer; duel integer; step integer;
  expected integer; max_movement integer:=0; low_pool integer; high_pool integer;
  newcomer_change integer:=0; count_matches integer:=8000;
begin
  perform setseed(0.42);
  for step in 1..count_matches loop
    select array_agg(id order by id) into roster from (select id from generate_series(1,48) as id order by random() limit 6) sample;
    select array_agg((player-1)*8+random()*360 order by idx) into performance from unnest(roster) with ordinality as p(player,idx);
    changes:=array_fill(0,array[6]);
    for i in 1..5 loop
      for j in i+1..6 loop
        a:=roster[i]; b:=roster[j];
        expected:=case when placements[a]<5 and placements[b]<5 then 48 when placements[a]<5 or placements[b]<5 then 32 else 24 end;
        duel:=public.rank_transfer(ratings[a],ratings[b],case when performance[i]>performance[j] then 1 else 0 end,expected,6);
        duel:=least(ratings[b]+changes[j],greatest(-ratings[a]-changes[i],duel));
        changes[i]:=changes[i]+duel;
        changes[j]:=changes[j]-duel;
      end loop;
    end loop;
    for i in 1..6 loop
      a:=roster[i];
      if a>=37 and placements[a]<5 then newcomer_change:=newcomer_change+changes[i]; end if;
      ratings[a]:=ratings[a]+changes[i];
      placements[a]:=placements[a]+1;
      max_movement:=greatest(max_movement,abs(changes[i]));
    end loop;
  end loop;
  select sum(x) into low_pool from unnest(ratings[1:12]) x;
  select sum(x) into high_pool from unnest(ratings[37:48]) x;
  return jsonb_build_object('matches',count_matches,'pool',(select sum(x) from unnest(ratings) x),
    'averageLower',round(low_pool/12.0,1),'averageUpper',round(high_pool/12.0,1),
    'upperPlacementGain',newcomer_change,'largestMovement',max_movement,'minimum',(select min(x) from unnest(ratings) x));
end;
$$;
