/**
 * The league chat's model list, and the sql.js release the edge function
 * loads. The second is the November 2026 outage: the build script uploaded
 * sql.js 1.15.2's wasm while the function's JS was 1.14.2, and every question
 * crashed the function.
 */

import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

import {
  CLAUDE_MODELS,
  DEFAULT_CLAUDE_MODEL,
  ENGINES,
  claudeModelLabel,
  claudeModelSupportsFallback,
  resolveClaudeModel,
  resolveEngine
} from '../leagueChatModels.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the league chat models', () => {
  it('defaults to Claude Sonnet 5.5, which is on the list', () => {
    expect(DEFAULT_CLAUDE_MODEL).toBe('claude-sonnet-5-5');
    expect(CLAUDE_MODELS[0].id).toBe(DEFAULT_CLAUDE_MODEL);
    expect(new Set(CLAUDE_MODELS.map((m) => m.id)).size).toBe(CLAUDE_MODELS.length);
  });

  it('reads a missing or unknown stored model as the default', () => {
    expect(resolveClaudeModel('claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(resolveClaudeModel(null)).toBe(DEFAULT_CLAUDE_MODEL);
    expect(resolveClaudeModel('claude-imaginary-9')).toBe(DEFAULT_CLAUDE_MODEL);
  });

  it('names a model, and knows which have server-side fallback', () => {
    expect(claudeModelLabel('claude-opus-5-5')).toBe('Claude Opus 5.5');
    expect(claudeModelSupportsFallback('claude-sonnet-5-5')).toBe(true);
    expect(claudeModelSupportsFallback('claude-haiku-5-5')).toBe(false);
  });

  it('is Claude unless Gemma was chosen', () => {
    expect(resolveEngine('gemma')).toBe(ENGINES.gemma);
    expect(resolveEngine(undefined)).toBe(ENGINES.claude);
    expect(resolveEngine('gpt')).toBe(ENGINES.claude);
  });

  it('every model id passes the settings table\'s check', () => {
    for (const { id } of CLAUDE_MODELS) expect(id).toMatch(/^claude-[a-z0-9-]+$/);
    expect(read('../../supabase/migrations/20261130120000_league_chat_claude.sql')).toContain(`DEFAULT '${DEFAULT_CLAUDE_MODEL}'`);
  });
});

describe('the edge function loads the sql.js release the build script writes', () => {
  it('imports, and names, the same sql.js version as package.json', () => {
    const fn = read('../../supabase/functions/league-chat/index.ts');
    const installed = JSON.parse(read('../../package.json')).dependencies['sql.js'].replace(/^[\^~]/, '');
    expect(fn.match(/npm:sql\.js@([\d.]+)/)?.[1]).toBe(installed);
    expect(fn.match(/SQL_JS_VERSION = '([\d.]+)'/)?.[1]).toBe(installed);
  });
});
