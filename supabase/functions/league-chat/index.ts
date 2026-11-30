// The league chat (JITS-42): an approved member asks anything about the
// league, and a model answers by querying a snapshot of the league's history.
//
// Two engines (services/leagueChatModels.js). Claude is the default: the
// model is `league_chat_settings.claude_model`, one setting for the whole
// league that an admin changes in Settings → League chat, and Claude looks
// things up through a `run_sql` tool (answerWithClaude). Gemma is the model the
// chat ran on before, behind the LLM_* secrets, and a member can switch their
// own chat to it; it replies with JSON (answerQuestion).
//
// This file is the I/O around services/leagueAgent.js, where the decisions
// live and are unit-tested in Node: the prompt, the query loop, and the check
// that refuses any number or member the queries did not return. Here: who is
// asking, the daily cap, loading the snapshot, calling the model, logging.
//
// The snapshot is a SQLite file in the private `league-chat` bucket, rebuilt by
// scripts/build-league-chat-db.js after every daily refresh and weekly sync. It
// is loaded into memory with sql.js — the same version that wrote it, whose
// wasm sits beside it — and cached for a few minutes. Model-written SQL runs
// there and nowhere else: it cannot reach the league's database.
//
// Deploy (one-time, from a machine linked to the project):
//   supabase secrets set SB_SECRET_KEY=<an sb_secret_… key>
//   supabase secrets set ANTHROPIC_API_KEY=…                  (Claude)
//   supabase secrets set LLM_BASE_URL=… LLM_API_KEY=… LLM_MODEL=…   (Gemma)
//   supabase functions deploy league-chat --no-verify-jwt
// An engine without its secrets says it is not switched on: there is no way
// to answer an open question without a model. After setting them, a GET to the
// function is the check (see `health` below).
//
// The sql.js JS here and the wasm it loads must be the same release, or the
// wasm refuses to link (2026-11: Dependabot moved the build script to 1.15.2
// while this said 1.14.2, and every question crashed the function). So the
// build script uploads the wasm under its version, `sql-wasm-<version>.wasm`,
// this loads the one matching SQL_JS_VERSION, and a test holds SQL_JS_VERSION
// to package.json. The snapshot file itself is readable by any release.
// `verify_jwt = false` in config.toml: the gateway's legacy JWT check does not
// apply to the new API keys, so the caller's session is checked here instead,
// with auth.getUser.

import Anthropic from 'npm:@anthropic-ai/sdk@1.13.0';
import { createClient } from 'npm:@supabase/supabase-js@2.115.0';
import initSqlJs from 'npm:sql.js@1.15.2';

import {
  answerQuestion,
  answerWithClaude,
  claudeRequestExtras,
  describeModelFailure,
  modelRequestOptions,
  openAiCompatibleModel
} from '../../../services/leagueAgent.js';
import { claudeModelSupportsFallback, ENGINES, resolveClaudeModel, resolveEngine } from '../../../services/leagueChatModels.js';
import { runQuery } from '../../../services/leagueSnapshot.js';
import { ownerKey } from '../../../utils/ownerAliases.js';

// Must equal the version in the import above; services/__tests__ checks both
// against package.json.
export const SQL_JS_VERSION = '1.15.2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const serviceKey = Deno.env.get('SB_SECRET_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const DAILY_LIMIT = Number(Deno.env.get('CHAT_DAILY_LIMIT') ?? 30);
const MAX_QUESTION = 300;
const SNAPSHOT_TTL_MS = 10 * 60 * 1000;
const BUCKET = 'league-chat';
const WASM_PATH = `sql-wasm-${SQL_JS_VERSION}.wasm`;
// Before the build script versioned the wasm it wrote this one name.
const LEGACY_WASM_PATH = 'sql-wasm.wasm';

// Supabase stops a request at its wall-clock limit; the loop starts no new
// model call after this, and answers with whatever the queries found.
const ANSWER_BUDGET_MS = 110 * 1000;

// Claude, if the key is set. One client per instance; a request's model comes
// from the settings row.
const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY');
const anthropic = anthropicKey ? new Anthropic({ apiKey: anthropicKey, timeout: 60 * 1000, maxRetries: 1 }) : null;

// The model, if one is configured. `connect` makes a client for one request,
// so each question's token counts are its own. LLM_THINKING=on lets a model
// that thinks before answering do so (see modelRequestOptions).
const llm = Deno.env.get('LLM_BASE_URL') && Deno.env.get('LLM_API_KEY') && Deno.env.get('LLM_MODEL')
  ? {
    name: Deno.env.get('LLM_MODEL')!,
    connect: (options: { maxTokens?: number; onUsage?: (u: any) => void } = {}) => openAiCompatibleModel({
      baseUrl: Deno.env.get('LLM_BASE_URL')!,
      apiKey: Deno.env.get('LLM_API_KEY')!,
      model: Deno.env.get('LLM_MODEL')!,
      extraBody: modelRequestOptions(Deno.env.get('LLM_MODEL'), { thinking: Deno.env.get('LLM_THINKING') === 'on' }),
      ...(options as any)
    })
  }
  : null;

// One open snapshot per warm instance, reloaded after SNAPSHOT_TTL_MS.
let SQL: any = null;
let cached: { db: any; loadedAt: number } | null = null;

async function loadReader(bucket: any) {
  let { data: wasm, error } = await bucket.download(WASM_PATH);
  if (error) ({ data: wasm, error } = await bucket.download(LEGACY_WASM_PATH));
  if (error) throw new Error(`snapshot reader missing: ${error.message}`);
  return initSqlJs({ wasmBinary: new Uint8Array(await wasm.arrayBuffer()) });
}

async function openSnapshot(supabase: any) {
  if (cached && Date.now() - cached.loadedAt < SNAPSHOT_TTL_MS) return cached.db;
  const bucket = supabase.storage.from(BUCKET);
  if (!SQL) SQL = await loadReader(bucket);
  const { data: file, error } = await bucket.download('league.sqlite');
  if (error) throw new Error(`snapshot missing: ${error.message}`);
  const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
  cached?.db.close();
  cached = { db, loadedAt: Date.now() };
  return db;
}

const one = (db: any, sql: string, params: unknown[] = []) => {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    return stmt.step() ? stmt.get() : null;
  } finally {
    stmt.free();
  }
};

// The health check (GET): which settings the function can see — present or
// not, never their values — whether the snapshot is in the bucket, and one
// tiny model call, so a mistyped secret shows up before a member asks anything.
// The model call is remembered per warm instance for HEALTH_TTL_MS, so the
// endpoint cannot be used to spend the model's daily allowance. Anyone can
// call it, so a failure is described in fixed words and its text goes to the
// function's logs, not the reply.
const HEALTH_TTL_MS = 10 * 60 * 1000;
let lastPing: { at: number; result: Record<string, unknown> } | null = null;

async function pingGemma() {
  if (!llm) return { ok: false, error: 'LLM_BASE_URL, LLM_API_KEY and LLM_MODEL are not all set' };
  if (lastPing && Date.now() - lastPing.at < HEALTH_TTL_MS) return { ...lastPing.result, cached: true };
  const started = Date.now();
  let result: Record<string, unknown>;
  try {
    let usage: Record<string, unknown> = {};
    const ping = llm.connect({ maxTokens: 20, onUsage: (u) => { usage = u; } });
    const reply = await ping([{ role: 'user', content: 'Reply with the single word: ok' }]);
    result = { ok: reply.trim().length > 0, reply: reply.trim().slice(0, 40), latencyMs: Date.now() - started, ...usage };
  } catch (e) {
    console.error('league-chat health: model call failed:', e);
    result = { ok: false, error: describeModelFailure(e), latencyMs: Date.now() - started };
  }
  lastPing = { at: Date.now(), result };
  return result;
}

// Claude's check costs nothing: retrieving the model proves the key works and
// the model exists, without generating a token.
let lastClaudeCheck: { at: number; model: string; result: Record<string, unknown> } | null = null;

async function checkClaude(model: string) {
  if (!anthropic) return { ok: false, error: 'ANTHROPIC_API_KEY is not set' };
  if (lastClaudeCheck && lastClaudeCheck.model === model && Date.now() - lastClaudeCheck.at < HEALTH_TTL_MS) {
    return { ...lastClaudeCheck.result, cached: true };
  }
  let result: Record<string, unknown>;
  try {
    const info = await anthropic.models.retrieve(model);
    result = { ok: true, model: info.id };
  } catch (e) {
    console.error('league-chat health: Claude check failed:', e);
    result = { ok: false, error: describeModelFailure(e) };
  }
  lastClaudeCheck = { at: Date.now(), model, result };
  return result;
}

/** The admin's Claude model; the default if the row is missing or unreadable. */
async function readClaudeModel(supabase: any) {
  const { data, error } = await supabase.from('league_chat_settings').select('claude_model').maybeSingle();
  if (error) console.error('league-chat: could not read league_chat_settings:', error);
  return resolveClaudeModel(data?.claude_model);
}

async function health() {
  const settings = Object.fromEntries(
    ['SB_SECRET_KEY', 'ANTHROPIC_API_KEY', 'LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL'].map((name) => [name, Boolean(Deno.env.get(name))])
  );
  let snapshot: Record<string, unknown> = { ok: false, error: 'SB_SECRET_KEY is not set' };
  let claudeModel = resolveClaudeModel(null);
  if (serviceKey) {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    claudeModel = await readClaudeModel(supabase);
    // Open it, not just list it: a reader that cannot load the file is the
    // failure a member would hit.
    try {
      const db = await openSnapshot(supabase);
      const builtAt = db.exec("select value from about where key = 'built_at'")[0]?.values?.[0]?.[0] ?? null;
      snapshot = { ok: true, builtAt, reader: SQL_JS_VERSION };
    } catch (e) {
      console.error('league-chat health: could not open the snapshot:', e);
      snapshot = { ok: false, error: 'the snapshot could not be opened', reader: SQL_JS_VERSION };
    }
  }
  const [claude, gemma] = await Promise.all([checkClaude(claudeModel), pingGemma()]);
  return json({
    ok: Boolean(serviceKey) && Boolean(snapshot.ok) && Boolean(claude.ok || gemma.ok),
    settings,
    claude: { model: claudeModel, ...claude },
    gemma: { model: llm?.name ?? null, ...gemma },
    snapshot
  });
}

type Turn = { role: 'user' | 'assistant'; content: string };

const cleanHistory = (raw: unknown): Turn[] =>
  (Array.isArray(raw) ? raw : [])
    .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m?.content === 'string')
    .slice(-6)
    .map((m: any) => ({ role: m.role, content: m.content.slice(0, 1200) }));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return health();
  if (!serviceKey) {
    console.error('league-chat: SB_SECRET_KEY is not set');
    return json({ error: 'Not configured' }, 500);
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // Who is asking: a signed-in, approved member (admins count), as for Takes.
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData } = token ? await supabase.auth.getUser(token) : { data: null };
  const user = userData?.user;
  if (!user) return json({ error: 'Sign in to ask the league.' }, 401);

  const [{ data: admin }, { data: approval }] = await Promise.all([
    supabase.from('league_admins').select('user_id').eq('user_id', user.id).maybeSingle(),
    supabase.from('member_approvals').select('status').eq('user_id', user.id).maybeSingle()
  ]);
  if (!admin && approval?.status !== 'approved') {
    return json({ error: 'Your account has not been approved yet.' }, 403);
  }

  let question = '';
  let history: Turn[] = [];
  let unhinged = false;
  let engine: string = ENGINES.claude;
  try {
    const body = await req.json();
    question = String(body?.question ?? '').trim().slice(0, MAX_QUESTION);
    history = cleanHistory(body?.history);
    // The chat window's voice switch; anything but `true` is the normal voice.
    unhinged = body?.unhinged === true;
    // The chat window's engine; anything but 'gemma' is Claude.
    engine = resolveEngine(body?.engine);
  } catch {
    return json({ error: 'Expected a JSON body with a question.' }, 400);
  }
  if (!question) return json({ error: 'Ask a question.' }, 400);

  const useClaude = engine === ENGINES.claude;
  const modelName = useClaude ? await readClaudeModel(supabase) : (llm?.name ?? null);

  const log = (row: Record<string, unknown>) =>
    supabase.from('chat_log').insert({ user_id: user.id, question, model: modelName, ...row });

  if (useClaude ? !anthropic : !llm) {
    await log({ kind: 'off', answer: '' });
    const text = useClaude
      ? "Claude isn't switched on for the league chat yet."
      : "Gemma isn't switched on for the league chat. Switch the chat back to Claude.";
    return json({ kind: 'off', text, queries: [], asOf: null, model: modelName });
  }

  // The daily cap, counted from the log.
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { count } = await supabase
    .from('chat_log')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .gte('created_at', since.toISOString());
  if ((count ?? 0) >= DAILY_LIMIT) {
    return json({ error: `That's ${DAILY_LIMIT} questions today. Ask again tomorrow.` }, 429);
  }

  const started = Date.now();
  const tokens: Record<string, number> = { prompt_tokens: 0, completion_tokens: 0 };
  try {
    const db = await openSnapshot(supabase);
    const about: Record<string, string | null> = {};
    for (const row of db.exec('select key, value from about')[0]?.values ?? []) about[row[0]] = row[1];
    const members: string[] = (db.exec('select owner from members order by owner')[0]?.values ?? []).map((r: any[]) => r[0]);

    // The asker is their display name, matched to an owner the way the rest of
    // the league does it (ownerKey); their opponent is this week's game.
    const displayName = user.user_metadata?.display_name ?? user.user_metadata?.full_name ?? '';
    const viewerName = members.find((m) => ownerKey(m) === ownerKey(displayName)) ?? null;
    const opponentName = viewerName && about.current_season && about.current_week
      ? (one(db, 'select opponent from games where season = ? and week = ? and owner = ?', [Number(about.current_season), Number(about.current_week), viewerName])?.[0] ?? null)
      : null;

    const context = { viewerName, opponentName, about, members, unhinged };
    const runSql = (sql: string) => runQuery(db, sql);
    let result: any;
    if (useClaude) {
      const extras = claudeRequestExtras(claudeModelSupportsFallback(modelName));
      result = await answerWithClaude({
        question,
        history,
        model: modelName!,
        runSql,
        context,
        deadline: started + ANSWER_BUDGET_MS,
        // `fallbacks` is a beta, so the call goes through client.beta.
        createMessage: (params: any) => anthropic!.beta.messages.create({ ...params, ...extras } as any)
      });
      tokens.prompt_tokens = result.usage.inputTokens;
      tokens.completion_tokens = result.usage.outputTokens;
      tokens.cache_read_tokens = result.usage.cacheReadTokens;
      tokens.cache_write_tokens = result.usage.cacheWriteTokens;
    } else {
      const model = llm!.connect({
        onUsage: (u) => {
          tokens.prompt_tokens += u.promptTokens;
          tokens.completion_tokens += u.completionTokens;
        }
      });
      result = await answerQuestion({ question, history, model, runSql, context });
    }

    await log({
      kind: result.kind,
      answer: result.text,
      queries: result.queries.map((q: any) => ({ sql: q.sql, rowCount: q.rowCount, error: q.error })),
      attempts: result.attempts,
      model_calls: result.modelCalls,
      problems: result.problems,
      ...tokens,
      latency_ms: Date.now() - started
    });

    const asOf = about.current_season
      ? about.last_scored_week ? `${about.current_season} week ${about.last_scored_week}` : `${about.current_season}, before week 1`
      : null;
    return json({ kind: result.kind, text: result.text, queries: result.queries, asOf, model: modelName });
  } catch (e) {
    console.error('league-chat failed:', e);
    await log({
      kind: 'error',
      problems: [String((e as Error)?.message ?? e).slice(0, 300)],
      ...tokens,
      latency_ms: Date.now() - started
    });
    return json({ error: 'Something went wrong answering that. Try again in a minute.' }, 500);
  }
});
