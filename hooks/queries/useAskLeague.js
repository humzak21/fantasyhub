/**
 * Asking the league chat. A mutation, not a query: each question is a fresh
 * request whose answer joins the conversation once, so there is nothing to
 * cache or invalidate. `history` is the conversation so far, for follow-ups;
 * `unhinged` is the voice the chat window's switch chose, `engine` its model
 * picker.
 *
 * `useLeagueChatSettings` is the one settings row (which Claude model answers),
 * and `useSetClaudeModel` the admin's change to it, which applies to every
 * member's next question.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { getDb } from '../../services/db/index.js';
import { qk } from './keys.js';

export function useAskLeague() {
  return useMutation({
    mutationFn: ({ question, history = [], unhinged = false, engine }) =>
      getDb().leagueChat.askLeague(question, { history, unhinged, engine })
  });
}

export function useLeagueChatSettings({ enabled = true } = {}) {
  return useQuery({
    queryKey: qk.leagueChat.settings(),
    queryFn: () => getDb().leagueChat.getChatSettings(),
    enabled,
    staleTime: 5 * 60 * 1000
  });
}

export function useSetClaudeModel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (model) => getDb().leagueChat.setClaudeModel(model),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.leagueChat.settings() })
  });
}
