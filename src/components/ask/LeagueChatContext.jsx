import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

import { useAskLeague, useLeagueChatSettings } from '../../../hooks/queries/index.js';
import { dismissKeyboard } from '../../utils/keyboardViewport.js';
import { claudeModelLabel, DEFAULT_CLAUDE_MODEL, ENGINES, resolveEngine } from '../../../services/leagueChatModels.js';

/**
 * The league chat's conversation, held above the routes so it survives
 * navigating between tabs. One provider in the shell; `useLeagueChat()` from
 * anywhere opens it, optionally with a question to ask (a taunt's "Ask og jits
 * about this rivalry").
 *
 * `unhinged` is the voice the window's switch chose; each question carries the
 * voice it was asked in, so flipping it mid-conversation changes the next
 * answer, not the earlier ones. `engine` is the window's model picker, Claude
 * (the default) or Gemma, and works the same way. Which Claude model answers
 * is not the member's: it is the league's setting, which an admin changes in
 * Settings → League chat, and `claudeLabel` names it.
 *
 * Outside the provider — a signed-out or unapproved viewer, or a test that
 * does not mount it — `useLeagueChat()` returns `available: false` and no-ops,
 * so a caller never has to check whether the chat exists before offering it.
 */

const LeagueChatContext = createContext(null);

const UNAVAILABLE = Object.freeze({
  available: false,
  isOpen: false,
  messages: [],
  isPending: false,
  unhinged: false,
  setUnhinged: () => {},
  engine: ENGINES.claude,
  setEngine: () => {},
  claudeLabel: claudeModelLabel(DEFAULT_CLAUDE_MODEL),
  open: () => {},
  close: () => {},
  send: () => {},
  reset: () => {}
});

/**
 * The voice switch is a preference, not a rule — like `confirmPreference.js`
 * — so it may live in this browser's storage. Losing it only means the chat
 * opens in the normal voice again.
 */
export const UNHINGED_KEY = 'ogjits:chat-unhinged';
const readUnhinged = () => {
  try { return localStorage.getItem(UNHINGED_KEY) === '1'; } catch { return false; }
};
const writeUnhinged = (on) => {
  try { if (on) localStorage.setItem(UNHINGED_KEY, '1'); else localStorage.removeItem(UNHINGED_KEY); } catch { /* a preference */ }
};

/** The model picker, a preference in this browser like the voice. Claude unless Gemma was chosen. */
export const ENGINE_KEY = 'ogjits:chat-engine';
const readEngine = () => {
  try { return resolveEngine(localStorage.getItem(ENGINE_KEY)); } catch { return ENGINES.claude; }
};
const writeEngine = (engine) => {
  try { if (engine === ENGINES.gemma) localStorage.setItem(ENGINE_KEY, engine); else localStorage.removeItem(ENGINE_KEY); } catch { /* a preference */ }
};

let nextId = 0;
const id = () => `m${(nextId += 1)}`;

/** Earlier turns as the model reads them: what was asked and what was said. */
export const historyOf = (messages) =>
  messages
    .filter((m) => !m.error && m.content)
    .map((m) => ({ role: m.role, content: m.content }));

/** `enabled` is the viewer being an approved member; without it the chat does not exist. */
export function LeagueChatProvider({ enabled = true, children }) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [unhinged, setUnhingedState] = useState(readUnhinged);
  const [engine, setEngineState] = useState(readEngine);
  const ask = useAskLeague();
  const { data: settings } = useLeagueChatSettings({ enabled });
  const claudeLabel = claudeModelLabel(settings?.claudeModel ?? DEFAULT_CLAUDE_MODEL);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const unhingedRef = useRef(unhinged);
  unhingedRef.current = unhinged;
  const engineRef = useRef(engine);
  engineRef.current = engine;

  const setUnhinged = useCallback((on) => {
    setUnhingedState(Boolean(on));
    writeUnhinged(Boolean(on));
  }, []);

  const setEngine = useCallback((next) => {
    const value = resolveEngine(next);
    setEngineState(value);
    writeEngine(value);
  }, []);

  const send = useCallback((question) => {
    const text = String(question ?? '').trim();
    if (!text || ask.isPending) return;
    const history = historyOf(messagesRef.current);
    setMessages((prev) => [...prev, { id: id(), role: 'user', content: text }]);
    ask.mutate({ question: text, history, unhinged: unhingedRef.current, engine: engineRef.current }, {
      onSuccess: (reply) => setMessages((prev) => [...prev, {
        id: id(),
        role: 'assistant',
        content: reply.text,
        kind: reply.kind,
        queries: reply.queries,
        asOf: reply.asOf,
        model: reply.model
      }]),
      onError: (error) => setMessages((prev) => [...prev, {
        id: id(),
        role: 'assistant',
        content: error?.message || 'Something went wrong. Try again in a minute.',
        error: true
      }])
    });
  }, [ask]);

  const open = useCallback((question) => {
    setIsOpen(true);
    if (question) send(question);
  }, [send]);

  const value = useMemo(() => ({
    available: true,
    isOpen,
    messages,
    isPending: ask.isPending,
    open,
    // Blur first: iOS leaves its keyboard's accessory bar on screen when the
    // focused field is taken away rather than blurred.
    close: () => { dismissKeyboard(); setIsOpen(false); },
    send,
    reset: () => setMessages([]),
    unhinged,
    setUnhinged,
    engine,
    setEngine,
    claudeLabel
  }), [isOpen, messages, ask.isPending, open, send, unhinged, setUnhinged, engine, setEngine, claudeLabel]);

  return <LeagueChatContext.Provider value={enabled ? value : UNAVAILABLE}>{children}</LeagueChatContext.Provider>;
}

export function useLeagueChat() {
  return useContext(LeagueChatContext) ?? UNAVAILABLE;
}
