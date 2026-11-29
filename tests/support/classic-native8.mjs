// Runs against a disposable loopback PostgreSQL server only.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { applyMigrations, migrationFiles, openNativePostgres } from './native-postgres.mjs';

const postgres = await openNativePostgres();
try {
  const migrations = await migrationFiles();
  await postgres.withDatabase(async (client, makePool) => {
    await applyMigrations(client, migrations);
    const pool = makePool('buzz_classic_concurrency', 20);
    try {
      async function rpc(name, args) {
        const connection = await pool.connect();
        try {
          await connection.query('begin');
          await connection.query('set local role service_role');
          const bindings = args.map((_, index) => '$' + (index + 1)).join(',');
          const { rows: [row] } = await connection.query('select public.' + name + '(' + bindings + ') value', args);
          await connection.query('commit');
          return row.value;
        } catch (error) {
          await connection.query('rollback');
          throw error;
        } finally {
          connection.release();
        }
      }

      const owner = randomUUID();
      const id = randomUUID();
      const hash = createHash('sha256').update(randomUUID()).digest('hex');
      await client.query('insert into auth.users(id) values($1)', [owner]);
      await client.query("insert into public.profiles(user_id,username) values($1,'classic_native')", [owner]);
      const questions = Array.from({ length: 7 }, (_, index) => ({
        id: 'classic-native-' + index, category: 'Bees', difficulty: 'Beginner', prompt: 'Name a fixture answer.',
        answers: [{ label: 'Honey', aliases: [], weight: 41 }, { label: 'Pollen', aliases: [], weight: 62 }],
      }));
      const initial = await rpc('classic_session_start', [id, hash, owner, JSON.stringify(questions)]);
      assert.equal(initial.game.deadline - initial.serverNow, 25_000);
      let packet = initial;
      const apply = (game, completedAt = null) =>
        rpc('classic_session_apply', [id, hash, game.revision - 1, JSON.stringify(game), completedAt]);
      const hit = () => ({
        ...packet.game, revision: packet.game.revision + 1, phase: 'reveal',
        rounds: [...packet.game.rounds, { outcome: 'correct', points: 60, attempts: 1, answer: 'Honey' }],
      });
      const answerReplays = await Promise.all(Array.from({ length: 20 }, () => apply(hit())));
      assert.ok(answerReplays.every(item => item.game.revision === 1 && item.game.rounds.length === 1));
      packet = answerReplays[0];
      for (let round = 1; round < 7; round++) {
        packet = await apply({ ...packet.game, index: round, revision: packet.game.revision + 1, phase: 'question' });
        packet = await apply(hit());
      }
      const proposal = { ...packet.game, revision: packet.game.revision + 1, phase: 'results' };
      const completedAt = new Date(packet.serverNow).toISOString();
      const resultReplays = await Promise.all(Array.from({ length: 20 }, () => apply(proposal, completedAt)));
      assert.ok(resultReplays.every(item => item.game.revision === 14 && item.game.rounds.length === 7));
      const summary = { score: 420, correct: 7, incorrect: 0, xp: 76, difficulty: 'Beginner',
        category: { Bees: { correct: 7, total: 7 } }, rare: 0, bestStreak: 7 };
      const save = () => rpc('classic_session_save', [id, hash, owner, JSON.stringify(summary)]);
      const receipts = await Promise.all(Array.from({ length: 20 }, save));
      assert.ok(receipts[0].includes('perfect-hive'));
      for (const receipt of receipts) assert.deepEqual(receipt, receipts[0]);
      assert.equal((await client.query('select count(*)::int total from public.player_matches where id=$1', [id])).rows[0].total, 1);
      assert.equal((await client.query('select count(*)::int total from public.p7_game_events where user_id=$1', [owner])).rows[0].total, 1);

      await Promise.all([save(), client.query('delete from auth.users where id=$1', [owner])]);
      assert.equal(await rpc('classic_session_load', [id, hash]), null);
      assert.equal((await client.query('select count(*)::int total from public.player_matches where id=$1', [id])).rows[0].total, 0);
      console.log(JSON.stringify({ version: postgres.server.version, answerReplays: 20, resultReplays: 20,
        saveReplays: 20, persistedMatches: 1, progressionEvents: 1, deletionRaceCompleted: true }, null, 2));
    } finally {
      await pool.end();
    }
  });
} finally {
  await postgres.close();
}
