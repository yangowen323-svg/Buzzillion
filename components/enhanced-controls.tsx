'use client';

import { Crosshair, Droplets, Flame, Lightbulb, Shield, Wind, Zap } from 'lucide-react';
import { useState } from 'react';
import { abilityIds, abilityInfo, loadoutSchema, presets, type Ability, type Balance, type Loadout } from '@/lib/enhanced/contracts';
import type { RoomCommand, RoomView } from '@/lib/multiplayer/contracts';

const key='buzzillion:enhanced-loadout';
const icons={haste:Wind,focus:Crosshair,inspire:Lightbulb,shield:Shield,mark:Flame,conversion:Droplets};

export function readGuestLoadout(): Loadout | undefined {
  try {
    const value=loadoutSchema.safeParse(JSON.parse(localStorage.getItem(key)??'null'));
    if (value.success) return value.data;
  } catch { /* Private browsing can disable storage. */ }
}
export function saveGuestLoadout(loadout:Loadout) {
  try { localStorage.setItem(key,JSON.stringify(loadout)); }
  catch { /* The current tab can still use its selected loadout. */ }
}

export function LoadoutPicker({ initial, balance, busy=false, save, title='Save loadout', guestPreset=false }:
  { initial:Loadout;balance:Balance;busy?:boolean;save:(ids:Loadout)=>void;title?:string;guestPreset?:boolean }) {
  const [ids,setIds]=useState<Ability[]>(initial);
  const valid=loadoutSchema.safeParse(ids);
  return <div className="enh-loadout">
    <div className="competitive-actions enh-presets" aria-label="Loadout presets">
      {Object.entries(presets).map(([label,preset])=><button type="button" key={label}
        className="secondary" onClick={()=>setIds(preset)}>{label}</button>)}
      {guestPreset && <button type="button" className="secondary"
        onClick={()=>setIds(readGuestLoadout() ?? initial)}>Use browser loadout</button>}
    </div>
    <div className="enh-grid">
      {abilityIds.map(id=>{
        const Icon=icons[id], item=abilityInfo[id], rule=balance.abilities[id], checked=ids.includes(id);
        return <button type="button" key={id} aria-pressed={checked}
          className="enh-choice" disabled={!checked && ids.length===3}
          onClick={()=>setIds(checked?ids.filter(x=>x!==id):[...ids,id])}>
          <Icon size={19}/><strong>{item.title}</strong><span className="enh-cost">{rule.cost} energy</span>
          <span className="enh-desc">{item.describe(rule.power)}</span>
        </button>;
      })}
    </div>
    <div className="competitive-actions">
      <button type="button" className="primary" disabled={!valid.success || busy}
        onClick={()=>{if(valid.success)save(valid.data);}}>{title}</button>
      <span className="subheading" role="status">{ids.length} of 3 equipped</span>
    </div>
  </div>;
}

export function EnhancedControls({room,seconds,busy,send}:{room:RoomView;seconds:number;busy:boolean;send:(cmd:RoomCommand)=>void}) {
  const state=room.enhanced;
  if (!state) return null;
  const energy=state.energy??(state.canPlay ? state.balance.start_energy : 0);
  const finalReveal=room.phase==='reveal' && room.round===room.settings.rounds;
  const submitted=room.members.some(member=>member.id===room.me && member.submitted);
  return <section className="enh-controls" aria-label="Enhanced abilities">
    <div className="enh-meters">
      <label><Zap size={16}/> Energy <strong>{energy}/{state.balance.capacity}</strong>
        <meter min={0} max={state.balance.capacity} value={energy}/></label>
      <span><Flame size={16}/> Streak <strong>{state.streak}</strong></span>
    </div>
    {state.hint && <p className="account-notice" role="status">One valid answer starts with <strong>{state.hint}</strong>.</p>}
    {finalReveal && state.converted && <p className="account-notice" role="status">Conversion added {state.conversion} final points.</p>}
    {state.canPlay && <div className="enh-ability-bar">
      {state.loadout.map(id=>{
        const Icon=icons[id],rule=state.balance.abilities[id],last=state.last[id]??0;
        const phaseReady=id==='conversion'?finalReveal && !state.converted:room.phase==='question' && !submitted && !state.used;
        const cooldown=last>0 && last+rule.cooldown>=room.round;
        const disabled=busy || !phaseReady || cooldown || energy<rule.cost || seconds===0;
        const status=((state.used===id && room.phase==='question') || (id==='conversion' && state.converted)) ? 'Activated'
          : cooldown?'Cooling down':energy<rule.cost?'Low energy':!phaseReady?'Unavailable':'Ready';
        return <div key={id} className="enh-ability">
          <button type="button" className="secondary" disabled={disabled}
            onClick={()=>send({action:'ability',roomId:room.id,round:room.round,ability:id,requestId:crypto.randomUUID()})}>
            <Icon size={17}/>{abilityInfo[id].title}
          </button>
          <small>{rule.cost} energy · {status}</small>
          <details><summary>Ability details</summary><p>{abilityInfo[id].describe(rule.power)}</p></details>
        </div>;
      })}
    </div>}
  </section>;
}

export function EnhancedBreakdown({room,round}:{room:RoomView;round:number}) {
  const result=room.enhanced?.breakdown.find(item=>item.round===round);
  if (!result) return null;
  return <dl className="enh-breakdown">
    <div><dt>Rarity</dt><dd>{result.rarity}</dd></div>
    <div><dt>Ability</dt><dd>+{result.ability}</dd></div>
    <div><dt>Streak</dt><dd>+{result.streak}</dd></div>
    <div><dt>Energy earned</dt><dd>+{result.energy}</dd></div>
    <div><dt>Score</dt><dd>{result.rarity+result.ability+result.streak}</dd></div>
  </dl>;
}
