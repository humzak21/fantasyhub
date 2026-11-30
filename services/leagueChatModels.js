/**
 * Which model answers the league chat: the one list, read by the edge
 * function, the chat window and the admin's setting.
 *
 * Two engines. Claude is the default: the Claude model is one setting for the
 * whole league (`league_chat_settings.claude_model`), chosen by an admin from
 * `CLAUDE_MODELS` in Settings → League chat. Gemma is the model the chat ran
 * on before, behind the LLM_* secrets, and a member can switch their own chat
 * to it in the chat window.
 *
 * Pure, and shared by Node, the browser and Deno.
 */

export const ENGINES = Object.freeze({ claude: 'claude', gemma: 'gemma' });
export const DEFAULT_ENGINE = ENGINES.claude;

export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5';

/**
 * The Claude models an admin may choose, newest first within each line.
 * `fallback`: the API accepts `fallbacks: "default"` for it, which retries a
 * safety decline on the model Anthropic recommends for that category. Claude
 * Haiku 5.5 has no server-side fallback, and the older models are left out of
 * it rather than guessed at.
 */
export const CLAUDE_MODELS = Object.freeze([
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'Default. Fast and capable.', fallback: true },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Stronger on hard questions, about twice the cost.', fallback: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Cheapest and quickest; weaker at long queries.', fallback: false },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', note: 'Most capable, and the most expensive by far.', fallback: true },
  { id: 'claude-opus-5', label: 'Claude Opus 5', note: 'Previous Opus.', fallback: true },
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5', note: 'Previous Sonnet.', fallback: false },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8', note: 'Older Opus.', fallback: false }
]);

const byId = new Map(CLAUDE_MODELS.map((m) => [m.id, m]));

/** The stored setting, or the default when it is missing or not on the list. */
export const resolveClaudeModel = (stored) => (byId.has(stored) ? stored : DEFAULT_CLAUDE_MODEL);

/** "Claude Sonnet 5.5" for a model id; the id itself for one not on the list. */
export const claudeModelLabel = (id) => byId.get(id)?.label ?? id ?? byId.get(DEFAULT_CLAUDE_MODEL).label;

export const claudeModelSupportsFallback = (id) => byId.get(id)?.fallback === true;

/** A member's engine choice, read from a request body or storage: anything but 'gemma' is Claude. */
export const resolveEngine = (value) => (value === ENGINES.gemma ? ENGINES.gemma : ENGINES.claude);
