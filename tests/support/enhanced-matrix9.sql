create function pg_temp.enhanced_matrix() returns jsonb language plpgsql as $$
declare
  balance jsonb:=public.enh_balance();
  ids text[]:=array['haste','focus','inspire','shield','mark','conversion'];
  costs int[]; powers int[]; cooldowns int[];
  scenario record; strategy text; a int; b int; c int; trial int; round_idx int; ability int;
  loadout int[]; last_used int[]; chosen int; opportunity int; best_value int;
  draw int; difficulty int; deadline int; threshold int; hint_draw int;
  weight int; roster int; other_valid int; other_same int; base int; vanilla_score int;
  correct boolean; vanilla boolean; haste_rescues boolean; hint_rescues boolean; used int;
  energy int; next_energy int; earned int; spent int; ending int; streak int; vanilla_streak int;
  total_score int; total_baseline int; maximum int; points int; passive int; passive_bonus int;
  contribution int[]; usage int[]; spend_by_ability int[];
  data jsonb:='[]'::jsonb;
  trials constant int:=48;
begin
  select array_agg((balance->'abilities'->id->>'cost')::int order by idx),
    array_agg((balance->'abilities'->id->>'power')::int order by idx),
    array_agg((balance->'abilities'->id->>'cooldown')::int order by idx)
    into costs,powers,cooldowns from unnest(ids) with ordinality as ability_ids(id,idx);
  for scenario in select * from (values
    ('novice',-14,62,-2300,35,1),
    ('regular',0,50,-600,55,1),
    ('expert',15,39,1100,65,1),
    ('quick-expert',15,39,3900,45,1),
    ('six-player',0,52,0,55,6)
  ) as parameters(name,skill,base_difficulty,timing_bias,hint_help,roster_size) loop
    roster:=scenario.roster_size;
    foreach strategy in array array['balanced','offensive','defensive'] loop
      for a in 1..4 loop for b in (a+1)..5 loop for c in (b+1)..6 loop
        loadout:=array[a,b,c];
        total_score:=0; total_baseline:=0; earned:=0; spent:=0; ending:=0; maximum:=0;
        usage:=array[0,0,0,0,0,0]; contribution:=usage; spend_by_ability:=usage;
        for trial in 1..trials loop
          last_used:=array[-10,-10,-10,-10,-10,-10];
          energy:=(balance->>'start_energy')::int;
          streak:=0; vanilla_streak:=0; points:=0; vanilla_score:=0;
          for round_idx in 1..10 loop
            -- Draws are shared by all strategy/loadout pairs in the same scenario.
            draw:=mod(trial*48271+round_idx*7559+trial*round_idx*17,100);
            difficulty:=scenario.base_difficulty+mod(trial*827+round_idx*411+trial*round_idx*11,55)-27;
            deadline:=mod(trial*7919+round_idx*1297+trial*round_idx*31,15500)-4100+scenario.timing_bias;
            hint_draw:=mod(trial*2657+round_idx*4933+trial*round_idx*23,100);
            threshold:=greatest(8,least(93,difficulty-scenario.skill));
            weight:=case when draw-threshold>=35 then 12 when draw-threshold>=13 then 35 else 70 end;
            other_valid:=case when roster=1 then 0 else mod(trial*13+round_idx*17+trial*round_idx,6) end;
            other_same:=case when weight<=15 then 0 else least(other_valid,(other_valid+1)/2) end;
            base:=public.mp_points(weight,other_valid+1,other_same+1,roster);
            vanilla:=draw>=threshold and deadline>=0;
            -- Haste can only recover a submission within the configured extension.
            haste_rescues:=draw>=threshold and deadline<0 and deadline>=-1000*powers[1];
            -- Model a private initial-letter hint as an imperfect aid to a near miss.
            hint_rescues:=powers[3]>0 and deadline>=0 and draw<threshold and draw>=threshold-19 and hint_draw<scenario.hint_help;
            correct:=vanilla; chosen:=0; best_value:=0;
            foreach ability in array loadout loop
              if ability=6 or last_used[ability]+cooldowns[ability]>=round_idx or energy<costs[ability] then continue; end if;
              -- Policies rank opportunities differently and make imperfect predictions.
              opportunity:=case ability
                when 1 then case when deadline<0 and deadline>=-1000*powers[1] and draw>=threshold-8 then 34 else 0 end
                when 2 then case when deadline>=0 and draw>=threshold+10 then 22 else 0 end
                when 3 then case when deadline>=0 and draw<threshold+5 and draw>=threshold-21 then 26 else 0 end
                when 4 then case when deadline<0 or draw<threshold+5 then 18 else 0 end
                when 5 then case when deadline>=0 and draw>=threshold+23 then 25 else 0 end end;
              if opportunity>0 then
                if strategy='defensive' and ability in (1,4) then opportunity:=opportunity+13; end if;
                if strategy='offensive' and ability in (2,3,5) then opportunity:=opportunity+13; end if;
              end if;
              if opportunity>best_value then chosen:=ability; best_value:=opportunity; end if;
            end loop;
            if chosen>0 then
              used:=costs[chosen];
              energy:=energy-used; spent:=spent+used;
              usage[chosen]:=usage[chosen]+1; last_used[chosen]:=round_idx;
              spend_by_ability[chosen]:=spend_by_ability[chosen]+used;
              correct:=vanilla or (chosen=1 and haste_rescues) or (chosen=3 and hint_rescues);
            end if;
            used:=(public.enh_score(case when correct then base else 0 end,streak,ids[chosen],balance)->>'total')::int;
            passive:=(public.enh_score(case when vanilla then base else 0 end,streak,null,balance)->>'total')::int;
            passive_bonus:=used-passive;
            if chosen>0 then contribution[chosen]:=contribution[chosen]+passive_bonus; end if;
            points:=points+used;
            vanilla_score:=vanilla_score+(public.enh_score(case when vanilla then base else 0 end,vanilla_streak,null,balance)->>'total')::int;
            streak:=case when correct then streak+1 else 0 end;
            vanilla_streak:=case when vanilla then vanilla_streak+1 else 0 end;
            next_energy:=public.enh_energy_after(balance,energy,case when correct then weight end);
            earned:=earned+next_energy-energy; energy:=next_energy;
            if energy<0 or energy>(balance->>'capacity')::int then raise exception 'energy outside bounds'; end if;
          end loop;
          if 6=any(loadout) and energy>costs[6] then
            passive_bonus:=(energy-costs[6])*powers[6];
            points:=points+passive_bonus; spent:=spent+energy;
            contribution[6]:=contribution[6]+passive_bonus;
            spend_by_ability[6]:=spend_by_ability[6]+energy;
            energy:=0; usage[6]:=usage[6]+1;
          end if;
          ending:=ending+energy; total_score:=total_score+points;
          total_baseline:=total_baseline+vanilla_score; maximum:=greatest(maximum,points);
        end loop;
        data:=data||jsonb_build_array(jsonb_build_object('scenario',scenario.name,'strategy',strategy,
          'loadout',array[ids[a],ids[b],ids[c]],'average',round(total_score::numeric/trials,2),
          'baseline',round(total_baseline::numeric/trials,2),'max',maximum,'trials',trials,
          'earned',earned,'spent',spent,'ending',ending,'usage',usage,
          'contribution',contribution,'spendByAbility',spend_by_ability));
      end loop; end loop; end loop;
    end loop;
  end loop;
  return data;
end;
$$;
