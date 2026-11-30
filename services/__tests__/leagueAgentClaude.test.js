/**
 * The league chat on Claude: the tool-use loop with recorded Messages API
 * responses against a real snapshot. Pinned: Claude's run_sql calls run and
 * their results go back as tool_results; parallel calls are answered in one
 * turn; the query cap holds at ten; an answer passes the same number check as
 * Gemma's; a refusal is said as one; the stable prompt is cached.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';

import { openFixtureSnapshot } from './leagueSnapshot.fixture.js';
import { runQuery } from '../leagueSnapshot.js';
import {
  answerWithClaude,
  buildSystemParts,
  claudeRequestExtras,
  RUN_SQL_TOOL,
  REFUSED_TEXT,
  MAX_QUERIES
} from '../leagueAgent.js';

let snap;
beforeAll(async () => { snap = await openFixtureSnapshot(); });

const context = () => ({
  viewerName: 'Anna Park',
  opponentName: 'Ben Cole',
  about: { first_season: '2024', current_season: '2025', current_week: '3', last_scored_week: '2' },
  members: ['Anna Park', 'Ben Cole', 'Cara Diaz']
});

const RECORD_SQL = "select sum(result='W') as wins, sum(result='L') as losses from games where owner = 'Anna Park' and opponent = 'Ben Cole' and result is not null";

let callId = 0;
const sql = (query) => ({ type: 'tool_use', id: `toolu_${(callId += 1)}`, name: 'run_sql', input: { sql: query } });
const turn = (content, stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', extra = {}) => ({
  content: content.map((b) => (typeof b === 'string' ? { type: 'text', text: b } : b)),
  stop_reason,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 },
  ...extra
});

/** A Messages API stand-in that replies from a script and keeps what it was sent. */
const scripted = (...responses) => {
  const createMessage = vi.fn(async (params) => {
    createMessage.sent.push(structuredClone(params));
    return responses.shift() ?? turn(['']);
  });
  createMessage.sent = [];
  return createMessage;
};

const ask = (question, createMessage, extra = {}) =>
  answerWithClaude({ question, createMessage, model: 'claude-sonnet-5-5', runSql: (q) => runQuery(snap.db, q), context: context(), ...extra });

describe('answerWithClaude', () => {
  it('runs a run_sql call, returns its result as a tool_result, and keeps a checked answer', async () => {
    const createMessage = scripted(turn([sql(RECORD_SQL)]), turn(["You're 2-1 against Ben."]));
    const result = await ask("What's my record against Ben?", createMessage);

    expect(result).toMatchObject({ kind: 'answer', text: "You're 2-1 against Ben.", attempts: 1, modelCalls: 2 });
    expect(result.queries[0]).toMatchObject({ sql: RECORD_SQL, ok: true, rows: [[2, 1]] });
    const second = createMessage.sent[1].messages;
    const [toolResult] = second.at(-1).content;
    expect(toolResult).toMatchObject({ type: 'tool_result', tool_use_id: second.at(-2).content[0].id });
    expect(toolResult.content).toContain('[2,1]');
    expect(toolResult.is_error).toBeUndefined();
  });

  it('sends the assistant turn back unchanged, thinking blocks included', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
    const createMessage = scripted(turn([thinking, sql(RECORD_SQL)]), turn(["You're 2-1 against Ben."]));
    await ask('Record vs Ben?', createMessage);
    expect(createMessage.sent[1].messages.at(-2)).toEqual({ role: 'assistant', content: [thinking, expect.objectContaining({ type: 'tool_use' })] });
  });

  it('answers parallel calls in one user turn, and marks a failed query as an error', async () => {
    const createMessage = scripted(
      turn([sql(RECORD_SQL), sql('select wins from nowhere')]),
      turn(["You're 2-1 against Ben."])
    );
    const result = await ask('Record vs Ben?', createMessage);
    const results = createMessage.sent[1].messages.at(-1).content;
    expect(results).toHaveLength(2);
    expect(results[1]).toMatchObject({ type: 'tool_result', is_error: true });
    expect(results[1].content).toMatch(/no such table/);
    expect(result.queries.map((q) => q.ok)).toEqual([true, false]);
  });

  it('runs at most ten queries and refuses the rest without running them', async () => {
    expect(MAX_QUERIES).toBe(10);
    const runSql = vi.fn((q) => runQuery(snap.db, q));
    const createMessage = scripted(
      turn(Array.from({ length: 9 }, () => sql('select 1 as n'))),
      turn([sql('select 1 as n'), sql('select 1 as n')]),
      turn(['Done: 1.'])
    );
    const result = await answerWithClaude({ question: 'Count to one', createMessage, model: 'm', runSql, context: context() });
    expect(runSql).toHaveBeenCalledTimes(10);
    expect(result.queries).toHaveLength(10);
    const [tenth, eleventh] = createMessage.sent[2].messages.at(-1).content;
    expect(tenth.content).toContain('That was the last query');
    expect(eleventh).toMatchObject({ is_error: true });
    expect(eleventh.content).toContain('past the limit of 10 queries');
    expect(result).toMatchObject({ kind: 'answer', text: 'Done: 1.' });
  });

  it('sends back an answer with an invented number, and shows the data after a second miss', async () => {
    const createMessage = scripted(turn([sql(RECORD_SQL)]), turn(["You're 3-1 against Ben."]), turn(["You're 4-1 against Ben."]));
    const result = await ask('Record vs Ben?', createMessage);
    expect(createMessage.sent[2].messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('3 is not in any query result') });
    expect(result).toMatchObject({ kind: 'data', attempts: 2 });
    expect(result.queries).toHaveLength(1);
  });

  it('never shows an answer that ran no query', async () => {
    const createMessage = scripted(turn(['Anna is 9-0 forever.']), turn(['Still 9-0.']));
    expect(await ask('Record?', createMessage)).toMatchObject({ kind: 'none', problems: expect.arrayContaining(['no query was run']) });
  });

  it('says a refusal as one, and does not retry it', async () => {
    const createMessage = scripted(turn([], 'refusal', { stop_details: { type: 'refusal', category: 'general_harms' } }));
    const result = await ask('Something out of bounds', createMessage);
    expect(result).toMatchObject({ kind: 'none', text: REFUSED_TEXT, problems: ['declined (general_harms)'] });
    expect(createMessage).toHaveBeenCalledTimes(1);
  });

  it('stops starting calls after the deadline and answers with what it found', async () => {
    let clock = 0;
    const createMessage = vi.fn(async () => { clock += 200; return turn([sql(RECORD_SQL)]); });
    const result = await ask('Record?', createMessage, { deadline: 300, now: () => clock });
    expect(createMessage).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ kind: 'data', problems: ['ran out of time'] });
  });

  it('adds up what the question cost, cache reads apart', async () => {
    const createMessage = scripted(turn([sql(RECORD_SQL)]), turn(["You're 2-1 against Ben."]));
    const { usage } = await ask('Record vs Ben?', createMessage);
    expect(usage).toEqual({ inputTokens: 200, outputTokens: 40, cacheReadTokens: 1800, cacheWriteTokens: 0 });
  });

  it('asks with one strict tool, adaptive thinking, and the stable prompt cached ahead of who is asking', async () => {
    const createMessage = scripted(turn([sql(RECORD_SQL)]), turn(["You're 2-1 against Ben."]));
    await ask('Record vs Ben?', createMessage, { history: [{ role: 'assistant', content: 'Hi' }, { role: 'user', content: 'Earlier?' }, { role: 'assistant', content: 'Yes.' }] });
    const params = createMessage.sent[0];
    expect(params.tools).toEqual([RUN_SQL_TOOL]);
    expect(RUN_SQL_TOOL).toMatchObject({ strict: true, input_schema: { additionalProperties: false, required: ['sql'] } });
    expect(params).toMatchObject({ model: 'claude-sonnet-5-5', thinking: { type: 'adaptive' }, cache_control: { type: 'ephemeral' } });
    expect(params).not.toHaveProperty('temperature');
    expect(params).not.toHaveProperty('tool_choice');
    const [stable, dynamic] = params.system;
    expect(stable.cache_control).toEqual({ type: 'ephemeral' });
    expect(stable.text).toContain('run_sql');
    expect(stable.text).not.toContain('Anna Park');
    expect(dynamic.text).toContain('The person asking is Anna Park');
    expect(dynamic.cache_control).toBeUndefined();
    // The conversation opens with the member, whatever history came first.
    expect(params.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });
});

describe('the prompt for each engine', () => {
  it('tells Gemma to reply in JSON and Claude to use the tool, with the same rules', () => {
    const gemma = buildSystemParts(context(), { protocol: 'json' }).stable;
    const claude = buildSystemParts(context(), { protocol: 'tools' }).stable;
    expect(gemma).toContain('Reply with ONE JSON object');
    expect(claude).not.toContain('JSON object');
    expect(claude).toContain('up to 10 queries');
    for (const prompt of [gemma, claude]) expect(prompt).toContain('Every number and every person in your answer must appear in a query result.');
  });

  it('asks for server-side fallback only for a model that supports it', () => {
    expect(claudeRequestExtras(true)).toEqual({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    expect(claudeRequestExtras(false)).toEqual({});
  });
});
