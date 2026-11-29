create function pg_temp.simulate_enhanced() returns jsonb language plpgsql as $$
declare
  balance jsonb:=public.enh_balance();
  ids text[]:=array['haste','focus','inspire','shield','mark','conversion'];
  uses int[]:=array[0,0,0,0,0,0];
  available int[]; last_round int[]; a int; b int; c int; trial int; round int; chosen int; ability int;
  draw int; difficulty int; remaining_ms int; weight int; base int; opportunity int; best_opportunity int;
  energy int; next_energy int; cost int; correct boolean; streak int; vanilla_streak int; vanilla boolean;
  score int; baseline int; played int:=0; maximum int:=0; minimum int:=2147483647;
  energy_earned int:=0; energy_spent int:=0; energy_final int:=0; total int:=0; baseline_total int:=0;
  loadout_score int; comparison jsonb:='[]'::jsonb;
begin
  for a in 1..4 loop for b in (a+1)..5 loop for c in (b+1)..6 loop
    available:=array[a,b,c];
    loadout_score:=0;
    for trial in 1..500 loop
      energy:=(balance->>'start_energy')::int;
      last_round:=array[-10,-10,-10,-10,-10,-10];
      streak:=0; vanilla_streak:=0; score:=0; baseline:=0;
      for round in 1..10 loop
        -- Every loadout sees an identical set of deterministic question difficulty and timing conditions.
        draw:=mod(trial * 48271 + round * 7559 + trial * round * 17,100);
        difficulty:=mod(trial * 827 + round * 411 + trial * round * 11,100);
        remaining_ms:=mod(trial * 7919 + round * 1297 + trial * round * 31,15000)-4200;
        weight:=case when difficulty < 24 then 10 else 65 end;
        vanilla:=draw>=difficulty/2+15 and remaining_ms>=0;
        correct:=vanilla;
        chosen:=0; best_opportunity:=0;
        foreach ability in array available loop
          if ability=6 or last_round[ability]+(balance->'abilities'->ids[ability]->>'cooldown')::int>=round
            or energy<(balance->'abilities'->ids[ability]->>'cost')::int then continue; end if;
          -- Strategies react to simulated time and confidence. These are synthetic player assumptions.
          opportunity:=case ability
            when 1 then case when remaining_ms<0 and draw>=difficulty/2+15 then 50 else 0 end
            when 2 then case when vanilla then 15 else 0 end
            when 3 then case when remaining_ms>=0 and draw<difficulty/2+15 and draw>=difficulty/2 then 45 else 0 end
            when 4 then case when not vanilla then 20 else 0 end
            when 5 then case when vanilla and weight=10 then 10 else 0 end end;
          if opportunity>best_opportunity then chosen:=ability; best_opportunity:=opportunity; end if;
        end loop;
        if chosen>0 then
          cost:=(balance->'abilities'->ids[chosen]->>'cost')::int;
          energy:=energy-cost; energy_spent:=energy_spent+cost; uses[chosen]:=uses[chosen]+1; last_round[chosen]:=round;
          correct:=correct or chosen in (1,3);
        end if;
        base:=public.mp_points(weight,1,1,1);
        score:=score+(public.enh_score(case when correct then base else 0 end,streak,ids[chosen],balance)->>'total')::int;
        baseline:=baseline+(public.enh_score(case when vanilla then base else 0 end,vanilla_streak,null,balance)->>'total')::int;
        streak:=case when correct then streak+1 else 0 end;
        vanilla_streak:=case when vanilla then vanilla_streak+1 else 0 end;
        next_energy:=public.enh_energy_after(balance,energy,case when correct then weight end);
        energy_earned:=energy_earned+next_energy-energy; energy:=next_energy;
        if energy<0 or energy>(balance->>'capacity')::int then raise exception 'energy outside bounds'; end if;
      end loop;
      if 6=any(available) and energy>1 then
        score:=score+(energy-1)*(balance->'abilities'->'conversion'->>'power')::int;
        energy_spent:=energy_spent+energy; energy:=0; uses[6]:=uses[6]+1;
      end if;
      maximum:=greatest(maximum,score); minimum:=least(minimum,score); total:=total+score; played:=played+1;
      energy_final:=energy_final+energy; loadout_score:=loadout_score+score; baseline_total:=baseline_total+baseline;
    end loop;
    comparison:=comparison||jsonb_build_array(jsonb_build_object('loadout',array[ids[a],ids[b],ids[c]],'average',round(loadout_score/500.0,2)));
  end loop; end loop; end loop;
  return jsonb_build_object('matches',played,'maximum',maximum,'minimum',minimum,'average',round(total::numeric/played,2),
    'baseline',round(baseline_total::numeric/played,2),'earned',energy_earned,'spent',energy_spent,'remaining',energy_final,
    'usage',(select jsonb_object_agg(ids[i],uses[i]) from generate_subscripts(ids,1) i),
    'strategies',(select jsonb_agg(item order by (item->>'average')::numeric desc,item->'loadout') from jsonb_array_elements(comparison) item));
end;
$$;
