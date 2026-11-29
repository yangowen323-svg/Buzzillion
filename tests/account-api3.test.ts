import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  const values = new Map<string, string>();
  const user = { id: 'bcef9e73-70ee-4617-96ca-f975f3c24431', email: 'test@example.test', email_confirmed_at: '2026-11-28T00:00:00Z', created_at: '2026-11-28T00:00:00Z' };
  return {
    values, user, current: vi.fn(), login: vi.fn(), signup: vi.fn(), verify: vi.fn(), sendReset: vi.fn(),
    update: vi.fn(), logout: vi.fn(), oauth: vi.fn(), database: vi.fn(), profile: vi.fn(), rpc: vi.fn(),
    record: vi.fn(), playerData: vi.fn(), extended: vi.fn(), fresh: vi.fn(), isFresh: vi.fn(), clear: vi.fn(), enabled: true,
  };
});
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => state.values.has(name) ? { name, value: state.values.get(name) } : undefined,
    set: (name: string, value: string) => state.values.set(name, value),
  }),
}));
vi.mock('../lib/server/supabase', () => ({
  config: () => state.enabled ? { url:'https://example.supabase.co', secretKey:'fixture-classic-cookie-key', google:true } : null,
  authClient: vi.fn(async () => ({ auth: {
    signInWithPassword:state.login, signUp:state.signup, verifyOtp:state.verify,
    resetPasswordForEmail:state.sendReset, updateUser:state.update, signOut:state.logout, signInWithOAuth:state.oauth,
  } })),
  currentUser: state.current, database: state.database, markFresh: state.fresh, isFresh: state.isFresh, clearSession: state.clear,
}));
vi.mock('../lib/server/players', () => ({
  profileFor: state.profile, recordVerifiedMatch: state.record,
  playerData: state.playerData, extendedAchievements: state.extended,
}));

import { POST as auth } from '../app/api/account/auth/route';
import { GET as callback, POST as confirmLink } from '../app/auth/callback/route';
import { GET as data, POST as settings } from '../app/api/account/data/route';
import { POST as classic } from '../app/api/classic/route';
import { startGame, type Game } from '../lib/game/engine';
import type { Question } from '../lib/game/schema';

const origin = 'http://localhost:3000';
function post(path: string, value: object, sender = origin) {
  return new Request(origin + path, { method:'POST', headers:{ origin:sender, 'Content-Type':'application/json' }, body:JSON.stringify(value) });
}
const authPost = (body: object) => auth(post('/api/account/auth', body));
const classicPost = (body: object) => classic(post('/api/classic', body));
const session = { access_token:'test-session-token' };
beforeEach(() => {
  vi.resetAllMocks();
  state.values.clear();
  state.enabled = true;
  state.current.mockResolvedValue(null);
  state.profile.mockResolvedValue({ username:'alpha' });
  state.logout.mockResolvedValue({ error:null });
  state.sendReset.mockResolvedValue({ error:null });
  state.rpc.mockResolvedValue({ data:true,error:null });
  state.database.mockReturnValue({ rpc:state.rpc });
});

it('returns extended achievement progress only for the signed-in profile', async () => {
  const request = new Request(origin + '/api/account/data?part=achievements&userId=other');
  expect((await data(request)).status).toBe(401);
  expect(state.extended).not.toHaveBeenCalled();
  state.current.mockResolvedValue(state.user);
  state.playerData.mockResolvedValue({ achievements: [] });
  state.extended.mockResolvedValue({ enhanced: {}, career: [{ key: 'p9-rare-flight', progress: 2, target: 3 }] });
  const response = await data(request);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({
    achievements: [],
    extendedAchievements: { enhanced: {}, career: [{ key: 'p9-rare-flight', progress: 2, target: 3 }] },
  });
  expect(state.extended).toHaveBeenCalledExactlyOnceWith(state.user.id);
});

it('validates signup, signs in confirmed identities and resists cross-origin auth', async () => {
  expect((await authPost({action:'register',email:'malformed',password:'0123456789'})).status).toBe(400);
  expect((await auth(post('/api/account/auth', {action:'logout'}, 'https://elsewhere.test'))).status).toBe(403);
  state.signup.mockResolvedValue({ data:{ session:null, user:null },error:null });
  expect((await (await authPost({action:'register',email:'TEST@example.test',password:'0123456789'})).json()).message).toMatch(/confirmation/);
  expect(state.signup).toHaveBeenCalledWith(expect.objectContaining({ email:'test@example.test' }));
  state.login.mockResolvedValueOnce({data:{user:{...state.user,email_confirmed_at:null},session},error:null})
    .mockResolvedValueOnce({data:{user:state.user,session},error:null});
  const login = {action:'login',email:state.user.email,password:'0123456789'};
  expect((await authPost(login)).status).toBe(401);
  expect((await (await authPost(login)).json()).next).toBe('/profile');
  expect(state.fresh).toHaveBeenCalledTimes(1);
  expect((await authPost({action:'logout'})).status).toBe(200);
  expect(state.clear).toHaveBeenCalled();
  state.oauth.mockResolvedValue({ data:{ url:'https://example.supabase.co/auth/v1/authorize' },error:null });
  expect((await (await authPost({action:'google'})).json()).next).toContain('/authorize');
  state.oauth.mockResolvedValue({ data:{ url:'https://elsewhere.test/oauth' },error:null });
  expect((await authPost({action:'google'})).status).toBe(503);
});

it('verifies callback tokens with fixed redirects and gates password reset and deletion', async () => {
  state.verify.mockResolvedValue({ data:{ user:state.user,session },error:null });
  const res = await callback(new Request(origin + '/auth/callback?token_hash=abcdefgh&type=recovery&next=https://elsewhere.test'));
  expect(res.headers.get('location')).toBe(origin + '/auth/confirm');
  expect(state.verify).not.toHaveBeenCalled();
  const foreign = await confirmLink(post('/auth/callback',{},'https://elsewhere.test'));
  expect(foreign.headers.get('location')).toBe(origin + '/login?notice=invalid-link');
  expect(state.verify).not.toHaveBeenCalled();
  const sameOriginForm = () => new Request(origin + '/auth/callback', {
    method:'POST',headers:{origin:'null','sec-fetch-site':'same-origin','sec-fetch-mode':'navigate'},
  });
  expect((await confirmLink(sameOriginForm())).headers.get('location')).toBe(origin + '/reset-password?verified=1');
  expect(state.verify).toHaveBeenCalledExactlyOnceWith({ token_hash:'abcdefgh', type:'recovery' });
  expect((await confirmLink(sameOriginForm())).headers.get('location')).toBe(origin + '/login?notice=invalid-link');
  expect((await authPost({action:'reset',email:state.user.email})).status).toBe(200);
  expect(state.sendReset).toHaveBeenCalledWith(state.user.email, {redirectTo:origin+'/auth/callback?flow=recovery'});
  state.current.mockResolvedValue(state.user);
  const password = {action:'password',password:'0123456789'};
  expect((await authPost(password)).status).toBe(403);
  const deletion = {action:'delete', confirmation:'alpha'};
  expect((await settings(post('/api/account/data', deletion))).status).toBe(403);
  state.isFresh.mockResolvedValue(true);
  state.update.mockResolvedValue({error:null});
  expect((await authPost(password)).status).toBe(200);
  const remove = vi.fn(async () => ({error:null}));
  state.database.mockReturnValue({rpc:state.rpc,auth:{admin:{deleteUser:remove}}});
  expect((await settings(post('/api/account/data', {...deletion, confirmation:'wrong'}))).status).toBe(400);
  expect((await settings(post('/api/account/data', deletion))).status).toBe(200);
  expect(remove).toHaveBeenCalledExactlyOnceWith(state.user.id);
});

it('blocks unsigned private reads and excessive attempts while allowing offline guests', async () => {
  expect((await data(new Request(origin + '/api/account/data?part=export'))).status).toBe(401);
  state.login.mockResolvedValue({ data:{user:null},error:{status:400} });
  for (let i = 0; i < 5; i++) expect((await authPost({action:'login',email:'limits@example.test',password:'x'})).status).toBe(401);
  state.rpc.mockResolvedValueOnce({ data:false,error:null });
  expect((await authPost({action:'login',email:'limits@example.test',password:'x'})).status).toBe(429);
  expect(state.login).toHaveBeenCalledTimes(5);
  state.enabled = false;
  expect(await (await data(new Request(origin + '/api/account/data'))).json()).toEqual({state:'offline'});
  const first = await (await classicPost({type:'start'})).json();
  expect(first.question.answers).toBeUndefined();
  const cookie = state.values.get('buzz-play');
  state.values.clear();
  expect((await classicPost({type:'skip',id:first.id,revision:first.revision})).status).toBe(404);
  expect(cookie).toBeDefined();
});

it('keeps registration and reset responses generic and honors closed registration', async () => {
  const register = { action:'register',email:'cohort@example.test',password:'only-for-fixture' };
  const reset = { action:'reset',email:register.email };
  state.signup.mockResolvedValueOnce({ data:{ user:null,session:null },error:null })
    .mockResolvedValueOnce({ data:{ user:null,session:null },error:{ status:422,message:'identity already registered' } })
    .mockResolvedValueOnce({ data:{ user:state.user,session },error:null });
  const response = await (await authPost(register)).json();
  expect(await (await authPost(register)).json()).toEqual(response);
  expect(await (await authPost(register)).json()).toEqual(response);
  expect(state.clear).toHaveBeenCalledTimes(1);
  expect(state.fresh).not.toHaveBeenCalled();
  const resetResponse = await (await authPost(reset)).json();
  state.sendReset.mockRejectedValueOnce(new Error('private provider details'));
  expect(await (await authPost(reset)).json()).toEqual(resetResponse);
  vi.stubEnv('BUZZILLION_REGISTRATION_OPEN','false');
  try {
    expect((await authPost(register)).status).toBe(403);
    expect((await authPost({action:'google'})).status).toBe(404);
    expect(state.signup).toHaveBeenCalledTimes(3);
    expect(state.oauth).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); }
});

it('binds result ownership at match start and commits only one verified summary on concurrent retries', async () => {
  state.current.mockResolvedValue(state.user);
  let active: { game: Game; questions: Question[]; userId: string; started: number; browserHash: string } | undefined;
  let save: Promise<unknown> | undefined;
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    if (name === 'ops_gate') return { data: true, error: null };
    if (name === 'question_play_policy') return { data: {}, error: null };
    if (name === 'classic_recent_question_ids') return { data: [], error: null };
    const now = Date.now();
    if (name === 'classic_session_start') {
      const questions = args.p_questions as Question[];
      const game = startGame(args.p_id as string, questions, now);
      active = { game, questions, userId: args.p_user as string, started: now, browserHash: args.p_browser_hash as string };
      return { data: { game, serverNow: now }, error: null };
    }
    if (!active || args.p_id !== active.game.id || args.p_browser_hash !== active.browserHash) return { data: null, error: null };
    if (name === 'classic_session_load') return { data: { ...active, serverNow: now }, error: null };
    if (name === 'classic_session_apply') {
      if (args.p_game && active.game.revision === args.p_revision) active.game = args.p_game as Game;
      return { data: { game: active.game, serverNow: now }, error: null };
    }
    if (name === 'classic_session_save' && active.userId === args.p_user) {
      save ??= Promise.resolve(state.record({
        ...(args.p_summary as object), userId: args.p_user, id: args.p_id, durationMs: now - active.started,
      }));
      return save.then(data => ({ data, error: null }));
    }
    throw new Error('Unexpected Classic RPC ' + name);
  });
  state.database.mockReturnValue({ rpc });
  let game = await (await classicPost({type:'start'})).json();
  for (let n = 0; n < 7; n++) {
    const question = active!.questions.find(q => q.id === game.question.id)!;
    game = await (await classicPost({type:'submit',id:game.id,revision:game.revision,answer:question.answers[0].label})).json();
    if (n < 6) game = await (await classicPost({type:'next',id:game.id,revision:game.revision})).json();
  }
  const finish = {type:'next',id:game.id,revision:game.revision};
  state.current.mockResolvedValue({...state.user,id:'another-user'});
  expect((await (await classicPost(finish)).json()).saveStatus).toBe('pending');
  expect(state.record).not.toHaveBeenCalled();
  expect(rpc.mock.calls.some(([name]) => name === 'classic_session_save')).toBe(false);
  state.current.mockResolvedValue(state.user);
  state.record.mockResolvedValue(['first-flight','perfect-hive']);
  const responses = await Promise.all(Array.from({length:4}, () => classicPost(finish).then(res => res.json())));
  expect(responses.map(result => result.saveStatus)).toEqual(['saved','saved','saved','saved']);
  expect(responses.every(result => result.unlockedAchievements.join(',') === 'first-flight,perfect-hive')).toBe(true);
  expect(state.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id:game.id, userId:state.user.id, correct:7, incorrect:0, xp:expect.any(Number), durationMs:expect.any(Number),
  }));
});
